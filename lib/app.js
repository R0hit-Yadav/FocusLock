// FocusLock API + pages as one Express app. Runs as a Vercel serverless function (api/index.js)
// and locally through server.js. All data lives in Supabase (Postgres + Storage). Live room traffic
// (WebRTC signalling, chat, whiteboard, presence) goes browser-to-browser over Supabase Realtime;
// the server only keeps the study clock, from heartbeats.
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
const CATALOG = require('../public/js/catalog.js');

const ROOT = path.join(__dirname, '..');
const POINTS_PER_HOUR = Number(process.env.POINTS_PER_HOUR || 10);
const TIMEZONE = process.env.APP_TIMEZONE || 'Asia/Kolkata';
const MAX_UPLOAD = 30 * 1024 * 1024;
const BUCKET = 'materials';
const BEAT_GAP = 45;          // seconds: the longest gap between heartbeats that still earns time
const GONE_MS = 60 * 1000;    // a room tab silent this long is treated as closed

const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SECRET = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SUPABASE_PUBLIC = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
if (!SUPABASE_URL || !SUPABASE_SECRET || !SUPABASE_PUBLIC) {
  console.error('FocusLock: set SUPABASE_URL, SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) and SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY).');
}
const sb = createClient(SUPABASE_URL || 'http://localhost', SUPABASE_SECRET || 'missing', { auth: { persistSession: false, autoRefreshToken: false } });
// Realtime channel names are derived from a server secret, so only logged-in users learn them.
const CHANNEL_KEY = crypto.createHash('sha256').update('focuslock-rooms:' + SUPABASE_SECRET).digest();
const channelFor = (room) => 'fl-' + crypto.createHmac('sha256', CHANNEL_KEY).update(room).digest('hex').slice(0, 24);

// unwrap a supabase-js result, throwing on error
async function q(p) {
  const { data, error } = await p;
  if (error) throw Object.assign(new Error(error.message), { status: 500 });
  return data;
}

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');

// ---------------------------------------------------------------- dates (in the students' time zone)
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const today = (d = new Date()) => dayFmt.format(d);
function weekStart() {
  const t = new Date(today() + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}
const uid = (n = 12) => crypto.randomBytes(n).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const pts = (secs) => +(secs / 3600 * POINTS_PER_HOUR).toFixed(1);
const myKey = (srn) => crypto.createHash('sha1').update(srn).digest('hex').slice(0, 10);

// ---------------------------------------------------------------- auth
const SRN_RE = /^[A-Z]{3}\d{7}$/;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
function parseCookies(h = '') {
  const out = {};
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
const rowToUser = (r) => r && ({ srn: r.srn, name: r.name, stage: r.stage, group: r.group, salt: r.salt, hash: r.hash, createdAt: Number(r.created_at) });
async function userFromCookie(cookieHeader) {
  const t = parseCookies(cookieHeader).fl_session;
  if (!t) return null;
  const rows = await q(sb.from('auth_tokens').select('users(*)').eq('token_hash', sha(t)).limit(1));
  return rowToUser(rows[0]?.users);
}
const publicUser = (u) => u && ({ srn: u.srn, name: u.name, stage: u.stage, group: u.group, createdAt: u.createdAt });
async function setSession(req, res, srn) {
  const token = uid(24);
  await q(sb.from('auth_tokens').insert({ token_hash: sha(token), srn, created_at: Date.now() }));
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `fl_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure ? '; Secure' : ''}`);
}
async function auth(req, res, next) {
  req.user = await userFromCookie(req.headers.cookie);
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
}
// basic brute-force guard for login / register (per server instance)
const attempts = new Map();
function throttle(req, res, next) {
  const k = req.ip, now = Date.now();
  const a = (attempts.get(k) || []).filter((t) => now - t < 15 * 60000);
  if (a.length >= 30) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  a.push(now); attempts.set(k, a); next();
}

function validateProfile({ name, stage, group }) {
  name = String(name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 40) return { error: 'Enter your full name (2–40 characters).' };
  const st = CATALOG.stage(stage);
  if (!st) return { error: 'Choose your CA stage.' };
  if (st.groups.length) { if (!st.groups.includes(group)) return { error: 'Choose your group.' }; }
  else group = null;
  return { name, stage, group };
}

app.use(express.json({ limit: '1mb' }));

app.post('/api/auth/register', throttle, async (req, res) => {
  const p = validateProfile(req.body || {});
  if (p.error) return res.status(400).json(p);
  const srn = String(req.body.srn || '').trim().toUpperCase().replace(/\s+/g, '');
  const password = String(req.body.password || '');
  if (!SRN_RE.test(srn)) return res.status(400).json({ error: 'Registration number should look like WRO0123456 (3 letters + 7 digits).' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  const salt = uid(16);
  const row = { srn, name: p.name, stage: p.stage, group: p.group, salt, hash: hashPw(password, salt), created_at: Date.now() };
  const { error } = await sb.from('users').insert(row);
  if (error?.code === '23505') return res.status(409).json({ error: 'This registration number already has an account. Log in instead.' });
  if (error) throw new Error(error.message);
  await setSession(req, res, srn);
  res.json({ user: publicUser(rowToUser(row)) });
});

app.post('/api/auth/login', throttle, async (req, res) => {
  const srn = String(req.body?.srn || '').trim().toUpperCase().replace(/\s+/g, '');
  const u = SRN_RE.test(srn) ? rowToUser((await q(sb.from('users').select('*').eq('srn', srn)))[0]) : null;
  const ok = u && crypto.timingSafeEqual(Buffer.from(hashPw(String(req.body?.password || ''), u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
  if (!ok) return res.status(401).json({ error: 'Registration number or password is incorrect.' });
  await setSession(req, res, srn);
  res.json({ user: publicUser(u) });
});

app.post('/api/auth/logout', async (req, res) => {
  const t = parseCookies(req.headers.cookie).fl_session;
  if (t) await q(sb.from('auth_tokens').delete().eq('token_hash', sha(t)));
  res.setHeader('Set-Cookie', 'fl_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user), pointsPerHour: POINTS_PER_HOUR }));
app.put('/api/me', auth, async (req, res) => {
  const p = validateProfile({ ...req.user, ...req.body });
  if (p.error) return res.status(400).json(p);
  await q(sb.from('users').update({ name: p.name, stage: p.stage, group: p.group }).eq('srn', req.user.srn));
  await q(sb.from('live').update({ name: p.name }).eq('srn', req.user.srn));
  res.json({ user: publicUser({ ...req.user, ...p }) });
});
app.post('/api/me/password', auth, async (req, res) => {
  const { current, next } = req.body || {};
  if (hashPw(String(current || ''), req.user.salt) !== req.user.hash) return res.status(400).json({ error: 'Current password is incorrect.' });
  if (String(next || '').length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  const salt = uid(16);
  await q(sb.from('users').update({ salt, hash: hashPw(String(next), salt) }).eq('srn', req.user.srn));
  res.json({ ok: true });
});

// ---------------------------------------------------------------- pages
const page = (f) => path.join(ROOT, 'views', f);
const needLogin = async (req, res, next) => ((await userFromCookie(req.headers.cookie)) ? next() : res.redirect('/login?next=' + encodeURIComponent(req.originalUrl)));
app.get('/app', needLogin, (_req, res) => res.sendFile(page('app.html')));
app.get('/room/:id', needLogin, (req, res) => (CATALOG.parseRoom(req.params.id) ? res.sendFile(page('room.html')) : res.redirect('/app#rooms')));
app.get('/login', async (req, res) => {
  if (await userFromCookie(req.headers.cookie)) {
    const next = String(req.query.next || '/app');
    return res.redirect(next.startsWith('/') && !next.startsWith('//') ? next : '/app');
  }
  res.sendFile(path.join(ROOT, 'public', 'login.html'));
});
// Local development only: on Vercel the CDN serves public/ (the build copies the vendor files in).
if (!process.env.VERCEL) {
  app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));
  const nm = (p) => path.join(ROOT, 'node_modules', p);
  app.use('/vendor/react', express.static(nm('react/umd')));
  app.use('/vendor/react-dom', express.static(nm('react-dom/umd')));
  app.use('/vendor/excalidraw', express.static(nm('@excalidraw/excalidraw/dist')));
  app.use('/vendor/faceapi', express.static(nm('@vladmandic/face-api/dist')));
  app.use('/vendor/supabase', express.static(nm('@supabase/supabase-js/dist/umd')));
  app.use('/models', express.static(nm('@vladmandic/face-api/model')));
}

// ---------------------------------------------------------------- study time (heartbeat clock)
// Time counts only in a study room, during an active session, while a face is on camera. The browser
// reports "present"/"away" every few seconds; the server measures the time between reports.
async function addSeconds(srn, subjectId, secs) {
  if (secs <= 0) return;
  await q(sb.rpc('add_study_seconds', { p_srn: srn, p_day: today(), p_subject: subjectId, p_secs: secs }));
}
// credit the time since the last heartbeat (if it was counting), then move the clock on
async function tick(row, now = Date.now()) {
  const gap = (now - Number(row.last_beat)) / 1000;
  if (row.counting && gap > 0 && gap <= BEAT_GAP) {
    await addSeconds(row.srn, row.subject_id, gap);
    row.verified = Number(row.verified) + gap;
  }
  row.last_beat = now;
}
const recount = (row) => { row.counting = !!(row.room_type === 'study' && row.session_state === 'active' && row.present); };
const saveLive = (row) => q(sb.from('live').update({
  name: row.name, present: row.present, counting: row.counting, last_beat: row.last_beat,
  session_state: row.session_state, session_start: row.session_start, session_end: row.session_end, verified: row.verified,
}).eq('id', row.id));
const sessionInfo = (row) => row.session_state && { state: row.session_state, start: Number(row.session_start), verified: Math.floor(Number(row.verified)) };

async function writeLog(row, progress, auto) {
  if (!row.session_state) return null;
  const end = Number(row.session_end || row.last_beat || Date.now());
  const log = {
    id: uid(8), srn: row.srn, subject_id: row.subject_id, room_id: row.room,
    start_ms: Number(row.session_start), end_ms: end, verified_sec: Math.round(Number(row.verified)),
    duration_sec: Math.round((end - Number(row.session_start)) / 1000),
    ...cleanProgress(progress || {}), auto: !!auto,
  };
  await q(sb.from('logs').insert(log));
  row.session_state = null; row.session_start = null; row.session_end = null; row.verified = 0;
  recount(row);
  return logOut(log);
}
// Tabs that stopped sending heartbeats (closed, crashed, laptop asleep): log their open session and remove them.
async function reap() {
  const gone = await q(sb.from('live').delete().lt('last_beat', Date.now() - GONE_MS).select('*'));
  for (const row of gone) if (row.session_state) await writeLog(row, { progress: '' }, true);
}
async function liveRows(filter) {
  await reap();
  let qq = sb.from('live').select('srn,name,room,counting');
  if (filter) qq = filter(qq);
  return q(qq);
}
async function myLive(req, res) {
  const id = String(req.body?.clientId || '');
  const rows = await q(sb.from('live').select('*').eq('id', id).eq('srn', req.user.srn));
  if (!rows[0]) { res.status(410).json({ error: 'You left the room. Reload to rejoin.' }); return null; }
  return rows[0];
}

const CLIENT_RE = /^[\w-]{10,40}$/;
app.post('/api/rooms/join', auth, async (req, res) => {
  const room = String(req.body?.room || '');
  const clientId = String(req.body?.clientId || '');
  const info = CATALOG.parseRoom(room);
  if (!info) return res.status(400).json({ error: 'Unknown room' });
  if (!CLIENT_RE.test(clientId)) return res.status(400).json({ error: 'Bad client id' });
  await reap();
  const now = Date.now();
  await q(sb.from('live').upsert({
    id: clientId, srn: req.user.srn, name: req.user.name, room, subject_id: info.subject.id, room_type: info.type,
    present: false, counting: false, last_beat: now, session_state: null, session_start: null, session_end: null, verified: 0,
  }));
  const [state, mine] = await Promise.all([
    q(sb.from('room_state').select('topic').eq('room', room)),
    q(sb.from('study_time').select('seconds').eq('srn', req.user.srn).eq('day', today())),
  ]);
  res.json({
    self: { id: clientId, name: req.user.name, studying: false, mic: true, cam: true, inSession: false, joinedAt: now },
    user: publicUser(req.user), room: { id: room, type: info.type, subject: info.subject },
    topic: state[0]?.topic || '', pointsPerHour: POINTS_PER_HOUR,
    todaySeconds: Math.round(mine.reduce((s, r) => s + r.seconds, 0)),
    realtime: { url: SUPABASE_URL, key: SUPABASE_PUBLIC, channel: channelFor(room) },
  });
});

app.post('/api/rooms/beat', auth, async (req, res) => {
  const row = await myLive(req, res); if (!row) return;
  await tick(row);
  if (typeof req.body.present === 'boolean') row.present = req.body.present;
  recount(row);
  await saveLive(row);
  res.json({ session: sessionInfo(row), counting: row.counting });
});

app.post('/api/rooms/session', auth, async (req, res) => {
  const row = await myLive(req, res); if (!row) return;
  const action = req.body.action;
  await tick(row);
  let log = null;
  if (action === 'start') {
    if (row.room_type !== 'study') return res.status(400).json({ error: 'Sessions run in study rooms' });
    if (!row.session_state) { row.session_start = Date.now(); row.verified = 0; }
    row.session_state = 'active'; row.session_end = null;
  } else if (action === 'stop') {
    if (!row.session_state) return res.status(400).json({ error: 'No active session' });
    row.session_state = 'stopped'; row.session_end = Date.now();
  } else if (action === 'log') {
    if (!row.session_state) return res.status(400).json({ error: 'No session to log' });
    if (row.session_state === 'active') row.session_end = Date.now();
    log = await writeLog(row, req.body.progress, false);
  } else return res.status(400).json({ error: 'Unknown action' });
  recount(row);
  await saveLive(row);
  res.json({ session: sessionInfo(row), counting: row.counting, log });
});

app.post('/api/rooms/leave', auth, async (req, res) => {
  const id = String(req.body?.clientId || '');
  const gone = await q(sb.from('live').delete().eq('id', id).eq('srn', req.user.srn).select('*'));
  for (const row of gone) {
    await tick(row);
    if (row.session_state) { if (row.session_state === 'active') row.session_end = Date.now(); await writeLog(row, { progress: '' }, true); }
  }
  res.json({ ok: true });
});

app.post('/api/rooms/topic', auth, async (req, res) => {
  const room = String(req.body?.room || '');
  if (!CATALOG.parseRoom(room)) return res.status(400).json({ error: 'Unknown room' });
  const topic = String(req.body?.topic || '').slice(0, 120);
  await q(sb.from('room_state').upsert({ room, topic, updated_at: Date.now() }));
  res.json({ topic });
});

async function leaderboard({ range = 'today', stage = '', roomId = '' } = {}) {
  const from = range === 'today' ? today() : range === 'week' ? weekStart() : null;
  let usersQ = sb.from('users').select('srn,name,stage');
  if (stage) usersQ = usersQ.eq('stage', stage);
  const [users, totals, live] = await Promise.all([q(usersQ), q(sb.rpc('study_totals', { p_from: from })), liveRows()]);
  const secs = new Map(totals.map((t) => [t.srn, Number(t.seconds)]));
  const online = new Set(live.map((u) => u.srn));
  const studying = new Set(live.filter((u) => u.counting).map((u) => u.srn));
  const inRoom = roomId ? new Set(live.filter((u) => u.room === roomId).map((u) => u.srn)) : null;
  return users
    .filter((u) => !inRoom || inRoom.has(u.srn))
    .map((u) => {
      const s = secs.get(u.srn) || 0;
      return { key: myKey(u.srn), name: u.name, stage: u.stage, seconds: Math.floor(s), points: pts(s), online: online.has(u.srn), studying: studying.has(u.srn) };
    })
    .filter((r) => r.seconds > 0 || r.online || range === 'all')
    .sort((a, b) => b.seconds - a.seconds);
}

app.get('/api/leaderboard', async (req, res) => {
  const me = await userFromCookie(req.headers.cookie);
  const rows = (await leaderboard({ range: req.query.range, stage: req.query.stage, roomId: req.query.room })).slice(0, 100);
  res.json({ rows, me: me ? myKey(me.srn) : null, pointsPerHour: POINTS_PER_HOUR });
});

app.get('/api/stats/public', async (_req, res) => {
  const [{ count }, totals, live] = await Promise.all([
    sb.from('users').select('srn', { count: 'exact', head: true }),
    q(sb.rpc('study_totals', { p_from: null })),
    liveRows(),
  ]);
  const secs = totals.reduce((s, t) => s + Number(t.seconds), 0);
  res.json({
    users: count || 0, hours: +(secs / 3600).toFixed(1),
    studying: new Set(live.filter((u) => u.counting).map((u) => u.srn)).size,
    online: new Set(live.map((u) => u.srn)).size, pointsPerHour: POINTS_PER_HOUR,
  });
});

app.get('/api/rooms/live', auth, async (_req, res) => {
  const out = {};
  for (const u of await liveRows()) (out[u.room] = out[u.room] || []).push({ name: u.name, studying: u.counting });
  res.json(out);
});

// ---------------------------------------------------------------- dashboard
const logOut = (l) => ({
  id: l.id, srn: l.srn, subjectId: l.subject_id, roomId: l.room_id, start: Number(l.start_ms), end: Number(l.end_ms),
  verifiedSec: l.verified_sec, durationSec: l.duration_sec, chapter: l.chapter, progress: l.progress,
  rating: l.rating, focus: l.focus, questions: l.questions, completed: l.completed, auto: l.auto,
});

app.get('/api/dashboard', auth, async (req, res) => {
  const srn = req.user.srn;
  await reap();
  const [timeRows, logRows] = await Promise.all([
    q(sb.from('study_time').select('day,subject_id,seconds').eq('srn', srn)),
    q(sb.from('logs').select('*').eq('srn', srn).order('start_ms', { ascending: false })),
  ]);
  const days = {};
  for (const r of timeRows) {
    const d = (days[r.day] = days[r.day] || { seconds: 0, subjects: {} });
    d.seconds += r.seconds; d.subjects[r.subject_id] = (d.subjects[r.subject_id] || 0) + r.seconds;
  }
  const secondsFrom = (from) => Object.entries(days).reduce((s, [k, d]) => s + (!from || k >= from ? d.seconds : 0), 0);
  const series = [];
  for (let i = 83; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = today(d);
    series.push({ date: k, seconds: Math.round(days[k]?.seconds || 0) });
  }
  // streak: consecutive days (ending today, or yesterday if nothing yet today) with >= 10 min
  let streak = 0, best = 0, run = 0;
  for (let i = 0; i < series.length; i++) { run = series[i].seconds >= 600 ? run + 1 : 0; best = Math.max(best, run); }
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].seconds >= 600) streak++;
    else if (i === series.length - 1) continue;
    else break;
  }
  const bySubject = {};
  for (const d of Object.values(days)) for (const [s, v] of Object.entries(d.subjects)) bySubject[s] = (bySubject[s] || 0) + v;
  const logs = logRows.map(logOut);
  const rated = logs.filter((l) => l.rating);
  const stageRows = await leaderboard({ range: 'all', stage: req.user.stage });
  const rank = stageRows.findIndex((r) => r.key === myKey(srn)) + 1;
  const total = secondsFrom(null);
  res.json({
    user: publicUser(req.user),
    pointsPerHour: POINTS_PER_HOUR,
    totals: {
      today: Math.round(secondsFrom(today())),
      week: Math.round(secondsFrom(weekStart())),
      total: Math.round(total),
      points: pts(total),
      streak, bestStreak: best,
      sessions: logs.length,
      avgRating: rated.length ? +(rated.reduce((s, l) => s + l.rating, 0) / rated.length).toFixed(1) : null,
      questions: logs.reduce((s, l) => s + (l.questions || 0), 0),
      rank, rankOf: stageRows.length,
      activeDays: Object.values(days).filter((d) => d.seconds >= 60).length,
    },
    series,
    subjects: Object.entries(bySubject).map(([id, seconds]) => ({ id, seconds: Math.round(seconds) })).sort((a, b) => b.seconds - a.seconds),
    logs: logs.slice(0, 300),
  });
});

app.delete('/api/logs/:id', auth, async (req, res) => {
  const gone = await q(sb.from('logs').delete().eq('id', req.params.id).eq('srn', req.user.srn).select('id'));
  if (!gone.length) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true }); // study time already earned stays in the daily totals
});
app.put('/api/logs/:id', auth, async (req, res) => {
  const rows = await q(sb.from('logs').update({ ...cleanProgress(req.body || {}), auto: false }).eq('id', req.params.id).eq('srn', req.user.srn).select('*'));
  if (!rows.length) return res.status(404).json({ error: 'Not found' });
  res.json({ log: logOut(rows[0]) });
});
function cleanProgress(p) {
  const n = (v, lo, hi) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null; };
  return {
    chapter: String(p.chapter || '').trim().slice(0, 120),
    progress: String(p.progress || '').trim().slice(0, 1500),
    rating: n(p.rating, 1, 5),
    focus: n(p.focus, 1, 5),
    questions: n(p.questions, 0, 1000) || 0,
    completed: !!p.completed,
  };
}

// ---------------------------------------------------------------- materials
// Upload flow: 1) POST /api/materials/upload-url checks the form and returns a signed Storage URL,
// 2) the browser PUTs the PDF straight to Supabase Storage, 3) POST /api/materials checks the file and lists it.
const matOut = (m, srn) => ({
  id: m.id, title: m.title, stage: m.stage, subjectId: m.subject_id, kind: m.kind, attempt: m.attempt, size: m.size,
  uploader: m.uploader, createdAt: Number(m.created_at), downloads: m.downloads, mine: m.uploader_srn === srn,
});
function validateMaterial(b) {
  const title = String(b.title || '').trim().slice(0, 140);
  const subj = CATALOG.subject(String(b.subject || ''));
  const kind = String(b.kind || '');
  if (!title) return { error: 'Give the file a title.' };
  if (!subj) return { error: 'Choose a subject.' };
  if (!CATALOG.MATERIAL_KINDS[kind]) return { error: 'Choose a type.' };
  return { title, subj, kind, attempt: String(b.attempt || '').trim().slice(0, 40) };
}
// upload ids are signed so a user can only register a file they were given a URL for
const uploadSig = (id, srn) => crypto.createHmac('sha256', CHANNEL_KEY).update('upload:' + id + ':' + srn).digest('hex').slice(0, 32);

app.get('/api/materials', auth, async (req, res) => {
  const { stage, subject, kind, q: needle } = req.query;
  let mq = sb.from('materials').select('*').order('created_at', { ascending: false });
  if (stage) mq = mq.eq('stage', String(stage));
  if (subject) mq = mq.eq('subject_id', String(subject));
  if (kind) mq = mq.eq('kind', String(kind));
  const n = String(needle || '').toLowerCase();
  const rows = (await q(mq)).filter((m) => !n || m.title.toLowerCase().includes(n));
  res.json({ rows: rows.map((m) => matOut(m, req.user.srn)) });
});
app.post('/api/materials/upload-url', auth, async (req, res) => {
  const v = validateMaterial(req.body || {});
  if (v.error) return res.status(400).json(v);
  const size = Number(req.body.size);
  if (!(size > 0)) return res.status(400).json({ error: 'Please upload a PDF file.' });
  if (size > MAX_UPLOAD) return res.status(413).json({ error: 'File is too large (max 30 MB).' });
  const id = uid(9);
  const data = await q(sb.storage.from(BUCKET).createSignedUploadUrl(`${id}.pdf`));
  res.json({ id, sig: uploadSig(id, req.user.srn), signedUrl: data.signedUrl });
});
app.post('/api/materials', auth, async (req, res) => {
  const b = req.body || {};
  const v = validateMaterial(b);
  if (v.error) return res.status(400).json(v);
  const id = String(b.id || '');
  if (!/^[\w-]{12}$/.test(id) || b.sig !== uploadSig(id, req.user.srn)) return res.status(400).json({ error: 'Upload not found. Try again.' });
  const listed = await q(sb.storage.from(BUCKET).list('', { search: id + '.pdf', limit: 1 }));
  const obj = listed.find((o) => o.name === id + '.pdf');
  if (!obj) return res.status(400).json({ error: 'Upload not found. Try again.' });
  // check it really is a PDF
  const signed = await q(sb.storage.from(BUCKET).createSignedUrl(`${id}.pdf`, 60));
  const head = Buffer.from(await (await fetch(signed.signedUrl, { headers: { range: 'bytes=0-4' } })).arrayBuffer()).subarray(0, 5).toString();
  if (head !== '%PDF-') {
    await sb.storage.from(BUCKET).remove([`${id}.pdf`]);
    return res.status(400).json({ error: 'Please upload a PDF file.' });
  }
  const m = {
    id, title: v.title, stage: v.subj.stage, subject_id: v.subj.id, kind: v.kind, attempt: v.attempt,
    size: Number(obj.metadata?.size || 0), uploader: req.user.name, uploader_srn: req.user.srn, created_at: Date.now(), downloads: 0,
  };
  await q(sb.from('materials').insert(m));
  res.json({ material: matOut(m, req.user.srn) });
});
app.get('/api/materials/:id/file', auth, async (req, res) => {
  const m = (await q(sb.from('materials').select('id,title').eq('id', req.params.id)))[0];
  if (!m) return res.status(404).send('Not found');
  const fname = m.title.replace(/[^\w\-. ]+/g, '').trim().slice(0, 80) || 'document';
  if (req.query.download) await q(sb.rpc('increment_downloads', { p_id: m.id }));
  const signed = await q(sb.storage.from(BUCKET).createSignedUrl(`${m.id}.pdf`, 60 * 10, req.query.download ? { download: fname + '.pdf' } : undefined));
  res.setHeader('cache-control', 'no-store');
  res.redirect(signed.signedUrl);
});
app.delete('/api/materials/:id', auth, async (req, res) => {
  const gone = await q(sb.from('materials').delete().eq('id', req.params.id).eq('uploader_srn', req.user.srn).select('id'));
  if (!gone.length) return res.status(404).json({ error: 'Not found' });
  await sb.storage.from(BUCKET).remove([`${gone[0].id}.pdf`]);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- Focus AI (Gemini)
const GEMINI_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODELS = (process.env.GEMINI_MODELS || 'gemini-flash-latest,gemini-3-flash-preview,gemini-3.5-flash-lite')
  .split(',').map((m) => m.trim()).filter(Boolean);

app.get('/api/config', (_req, res) => res.json({ ai: !!GEMINI_KEY, pointsPerHour: POINTS_PER_HOUR }));

app.post('/api/bot', auth, async (req, res) => {
  const { messages = [], topic = '', room = '' } = req.body || {};
  const info = CATALOG.parseRoom(room);
  const st = CATALOG.stage(req.user.stage);
  const last = String(messages[messages.length - 1]?.content || '');
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.setHeader('cache-control', 'no-cache');
  if (!GEMINI_KEY) return res.end(offlineBot(last));

  const sys =
    `You are Focus AI, a CA (Chartered Accountancy, ICAI India) study coach inside FocusLock. Today's date is ${today()}; apply the provisions and rates relevant to the student's upcoming exam attempt. ` +
    `The student is ${req.user.name}, at CA ${st?.name || ''} level${req.user.group ? ` (${CATALOG.GROUPS[req.user.group]})` : ''}. ` +
    (info ? `They are in the ${info.typeInfo.name} for Paper ${info.subject.paper}: ${info.subject.name} (CA ${CATALOG.stage(info.subject.stage).name}). ` : '') +
    (topic ? `The room's current topic is "${String(topic).slice(0, 120)}". ` : '') +
    (info?.type === 'doubt'
      ? 'Act as a doubt solver: answer the exact doubt step by step, cite the relevant Section / Standard (Ind AS, AS, SA, Companies Act, Income-tax Act, CGST Act) where it applies, and show workings for numericals in a small table. '
      : 'Keep answers short so the student can get back to focused study. ') +
    'Follow the ICAI new-scheme syllabus. Mention when a rule depends on the applicable assessment year or amendments and suggest checking the latest ICAI study material and RTP. ' +
    'Use Markdown (headings, bullet lists, **bold**, tables, code blocks) but no LaTeX. When quizzing, ask first and reveal answers only when asked. Reply in the language the student writes in (English, Hindi or Hinglish).';

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: sys }] },
    contents: messages.slice(-16).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content || '').slice(0, 6000) }] })),
    generationConfig: { temperature: 0.6, maxOutputTokens: 3072 },
  });

  let lastErr = 'unknown error';
  for (const model of GEMINI_MODELS) {
    let r;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY }, body,
      });
    } catch (e) { lastErr = e.message; continue; }
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      lastErr = j?.error?.message || `HTTP ${r.status}`;
      if ([404, 429, 500, 503].includes(r.status)) continue;
      break;
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '', sent = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          try {
            const j = JSON.parse(line.slice(5));
            const text = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
            if (text) { res.write(text); sent += text.length; }
          } catch { /* partial line */ }
        }
      }
    } catch (e) { if (!sent) { lastErr = e.message; continue; } }
    if (!sent) res.write("I couldn't come up with an answer to that. Try rephrasing it?");
    return res.end();
  }
  res.end(`⚠️ Focus AI is unavailable right now (${lastErr}). Please try again in a moment.\n\n${offlineBot(last)}`);
});

function offlineBot(q) {
  const t = q.toLowerCase();
  if (/plan|schedule|timetable/.test(t)) return '1. List chapters by weightage (check the latest ICAI study material)\n2. Put the hardest paper in your most alert hours\n3. Solve the latest **RTP** and **MTP** after each chapter\n4. Keep one revision slot every day';
  if (/revise|revision|remember|memor/.test(t)) return 'Use **active recall** (close the book and write the provisions you remember) and **spaced repetition** (revise after 1, 3 and 7 days). Attempt past papers under exam timing.';
  return 'Focus AI is not configured on this server (set GEMINI_API_KEY), so I can only share general study tips. Try the latest ICAI RTPs and MTPs from the Materials tab.';
}

app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
  console.error(err);
  if (res.headersSent) return res.end();
  res.status(err.status || 500).json({ error: 'Something went wrong. Please try again.' });
});

module.exports = app;
