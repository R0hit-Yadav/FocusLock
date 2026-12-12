// FocusLock – study rooms for CA students: accounts, subject rooms (study + doubt), video, chat,
// whiteboard, Gemini AI coach, camera-verified sessions with progress logs, dashboard, materials.
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');
const CATALOG = require('./public/js/catalog.js');

// Load .env (KEY=value lines) without an extra dependency.
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* no .env file */ }

const PORT = process.env.PORT || 3000;
const POINTS_PER_HOUR = Number(process.env.POINTS_PER_HOUR || 10);
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'db.json');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
const MAX_UPLOAD = 30 * 1024 * 1024;
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
app.set('trust proxy', true);
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 5e6 });

// ---------------------------------------------------------------- storage
let db = { users: {}, tokens: {}, days: {}, logs: [], materials: [] };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch { /* fresh */ }
let dirty = false;
const save = () => { dirty = true; };
function flush() {
  if (!dirty) return;
  dirty = false;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
setInterval(flush, 4000);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { try { bankAll(); flush(); } finally { process.exit(0); } });

const today = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); // local date
  return z.toISOString().slice(0, 10);
};
const uid = (n = 12) => crypto.randomBytes(n).toString('base64url');

// ---------------------------------------------------------------- auth
const SRN_RE = /^[A-Z]{3}\d{7}$/;
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString('hex');
function parseCookies(h = '') {
  const out = {};
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
function userFromCookie(cookieHeader) {
  const t = parseCookies(cookieHeader).fl_session;
  const rec = t && db.tokens[t];
  if (!rec) return null;
  return db.users[rec.srn] || null;
}
const publicUser = (u) => u && ({ srn: u.srn, name: u.name, stage: u.stage, group: u.group, createdAt: u.createdAt });
function setSession(req, res, srn) {
  const token = uid(24);
  db.tokens[token] = { srn, created: Date.now() };
  save();
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `fl_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure ? '; Secure' : ''}`);
}
function auth(req, res, next) {
  req.user = userFromCookie(req.headers.cookie);
  if (!req.user) return res.status(401).json({ error: 'Please log in' });
  next();
}
// basic brute-force guard for login / register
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

app.post('/api/auth/register', throttle, (req, res) => {
  const p = validateProfile(req.body || {});
  if (p.error) return res.status(400).json(p);
  const srn = String(req.body.srn || '').trim().toUpperCase().replace(/\s+/g, '');
  const password = String(req.body.password || '');
  if (!SRN_RE.test(srn)) return res.status(400).json({ error: 'Registration number should look like WRO0123456 (3 letters + 7 digits).' });
  if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  if (db.users[srn]) return res.status(409).json({ error: 'This registration number already has an account. Log in instead.' });
  const salt = uid(16);
  db.users[srn] = { srn, ...p, salt, hash: hashPw(password, salt), createdAt: Date.now() };
  save();
  setSession(req, res, srn);
  res.json({ user: publicUser(db.users[srn]) });
});

app.post('/api/auth/login', throttle, (req, res) => {
  const srn = String(req.body?.srn || '').trim().toUpperCase().replace(/\s+/g, '');
  const u = db.users[srn];
  const ok = u && crypto.timingSafeEqual(Buffer.from(hashPw(String(req.body?.password || ''), u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
  if (!ok) return res.status(401).json({ error: 'Registration number or password is incorrect.' });
  setSession(req, res, srn);
  res.json({ user: publicUser(u) });
});

app.post('/api/auth/logout', (req, res) => {
  const t = parseCookies(req.headers.cookie).fl_session;
  if (t) { delete db.tokens[t]; save(); }
  res.setHeader('Set-Cookie', 'fl_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ user: publicUser(req.user), pointsPerHour: POINTS_PER_HOUR }));
app.put('/api/me', auth, (req, res) => {
  const p = validateProfile({ ...req.user, ...req.body });
  if (p.error) return res.status(400).json(p);
  Object.assign(req.user, p); save();
  for (const u of Object.values(live)) if (u.srn === req.user.srn) u.name = p.name;
  res.json({ user: publicUser(req.user) });
});
app.post('/api/me/password', auth, (req, res) => {
  const { current, next } = req.body || {};
  if (hashPw(String(current || ''), req.user.salt) !== req.user.hash) return res.status(400).json({ error: 'Current password is incorrect.' });
  if (String(next || '').length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  req.user.salt = uid(16); req.user.hash = hashPw(String(next), req.user.salt); save();
  res.json({ ok: true });
});

// ---------------------------------------------------------------- pages
const page = (f) => path.join(__dirname, 'views', f);
const needLogin = (req, res, next) => (userFromCookie(req.headers.cookie) ? next() : res.redirect('/login?next=' + encodeURIComponent(req.originalUrl)));
app.get('/app', needLogin, (_req, res) => res.sendFile(page('app.html')));
app.get('/room/:id', needLogin, (req, res) => (CATALOG.parseRoom(req.params.id) ? res.sendFile(page('room.html')) : res.redirect('/app#rooms')));
app.get('/login', (req, res) => (userFromCookie(req.headers.cookie) ? res.redirect(String(req.query.next || '/app').startsWith('/') ? String(req.query.next || '/app') : '/app') : res.sendFile(path.join(__dirname, 'public', 'login.html'))));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// front-end libraries from node_modules (no CDN needed)
const nm = (p) => path.join(__dirname, 'node_modules', p);
app.use('/vendor/react', express.static(nm('react/umd')));
app.use('/vendor/react-dom', express.static(nm('react-dom/umd')));
app.use('/vendor/excalidraw', express.static(nm('@excalidraw/excalidraw/dist')));
app.use('/vendor/faceapi', express.static(nm('@vladmandic/face-api/dist')));
app.use('/models', express.static(nm('@vladmandic/face-api/model')));

// ---------------------------------------------------------------- study time
const live = {}; // socketId -> { id, srn, name, room, subjectId, type, mic, cam, present, counting, since, session }
const roomBoards = {}; // roomId -> { topic, board: { elementId: element } }

function addSeconds(srn, subjectId, secs) {
  if (secs <= 0) return;
  const days = (db.days[srn] = db.days[srn] || {});
  const d = (days[today()] = days[today()] || { seconds: 0, subjects: {} });
  d.seconds += secs;
  d.subjects[subjectId] = (d.subjects[subjectId] || 0) + secs;
  save();
}
// Time counts only in a study room, during an active session, while a face is on camera.
function bank(u) {
  if (u.counting && u.since) {
    const secs = (Date.now() - u.since) / 1000;
    addSeconds(u.srn, u.subjectId, secs);
    if (u.session) u.session.verified += secs;
    u.since = Date.now();
  }
}
function recount(u) {
  const should = !!(u.type === 'study' && u.session && u.session.state === 'active' && u.present);
  if (should === u.counting) return false;
  if (u.counting) bank(u);
  u.counting = should; u.since = should ? Date.now() : null;
  return true;
}
function bankAll() { Object.values(live).forEach(bank); }
const liveExtra = (srn) => Object.values(live).filter((u) => u.srn === srn && u.counting && u.since).reduce((s, u) => s + (Date.now() - u.since) / 1000, 0);
const isOnline = (srn) => Object.values(live).some((u) => u.srn === srn);
const isStudying = (srn) => Object.values(live).some((u) => u.srn === srn && u.counting);

function secondsIn(srn, from) {
  let s = 0;
  for (const [day, d] of Object.entries(db.days[srn] || {})) if (!from || day >= from) s += d.seconds;
  return s;
}
const weekStart = () => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return today(d); };
const pts = (secs) => +(secs / 3600 * POINTS_PER_HOUR).toFixed(1);

function leaderboard({ range = 'today', stage = '', roomId = '' } = {}) {
  const from = range === 'today' ? today() : range === 'week' ? weekStart() : '';
  const inRoom = roomId ? new Set(Object.values(live).filter((u) => u.room === roomId).map((u) => u.srn)) : null;
  return Object.values(db.users)
    .filter((u) => (!stage || u.stage === stage) && (!inRoom || inRoom.has(u.srn)))
    .map((u) => {
      const secs = secondsIn(u.srn, from) + liveExtra(u.srn);
      return { key: crypto.createHash('sha1').update(u.srn).digest('hex').slice(0, 10), name: u.name, stage: u.stage, seconds: Math.floor(secs), points: pts(secs), online: isOnline(u.srn), studying: isStudying(u.srn) };
    })
    .filter((r) => r.seconds > 0 || r.online || range === 'all')
    .sort((a, b) => b.seconds - a.seconds);
}
const myKey = (srn) => crypto.createHash('sha1').update(srn).digest('hex').slice(0, 10);

app.get('/api/leaderboard', (req, res) => {
  const me = userFromCookie(req.headers.cookie);
  const rows = leaderboard({ range: req.query.range, stage: req.query.stage, roomId: req.query.room }).slice(0, 100);
  res.json({ rows, me: me ? myKey(me.srn) : null, pointsPerHour: POINTS_PER_HOUR });
});

app.get('/api/stats/public', (_req, res) => {
  const users = Object.keys(db.users).length;
  const secs = Object.keys(db.users).reduce((s, k) => s + secondsIn(k) + liveExtra(k), 0);
  const studying = new Set(Object.values(live).filter((u) => u.counting).map((u) => u.srn)).size;
  res.json({ users, hours: +(secs / 3600).toFixed(1), studying, online: new Set(Object.values(live).map((u) => u.srn)).size, pointsPerHour: POINTS_PER_HOUR });
});

app.get('/api/rooms/live', auth, (_req, res) => {
  const out = {};
  for (const u of Object.values(live)) {
    (out[u.room] = out[u.room] || []).push({ name: u.name, studying: u.counting });
  }
  res.json(out);
});

// ---------------------------------------------------------------- dashboard
app.get('/api/dashboard', auth, (req, res) => {
  bankAll();
  const srn = req.user.srn;
  const days = db.days[srn] || {};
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
  for (const d of Object.values(days)) for (const [s, v] of Object.entries(d.subjects || {})) bySubject[s] = (bySubject[s] || 0) + v;
  const logs = db.logs.filter((l) => l.srn === srn).sort((a, b) => b.start - a.start);
  const rated = logs.filter((l) => l.rating);
  const stageRows = leaderboard({ range: 'all', stage: req.user.stage });
  const rank = stageRows.findIndex((r) => r.key === myKey(srn)) + 1;
  const total = secondsIn(srn);
  res.json({
    user: publicUser(req.user),
    pointsPerHour: POINTS_PER_HOUR,
    totals: {
      today: Math.round(secondsIn(srn, today())),
      week: Math.round(secondsIn(srn, weekStart())),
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

app.delete('/api/logs/:id', auth, (req, res) => {
  const i = db.logs.findIndex((l) => l.id === req.params.id && l.srn === req.user.srn);
  if (i < 0) return res.status(404).json({ error: 'Not found' });
  db.logs.splice(i, 1); save(); // study time already earned stays in the daily totals
  res.json({ ok: true });
});
app.put('/api/logs/:id', auth, (req, res) => {
  const l = db.logs.find((x) => x.id === req.params.id && x.srn === req.user.srn);
  if (!l) return res.status(404).json({ error: 'Not found' });
  Object.assign(l, cleanProgress(req.body || {}), { auto: false }); save();
  res.json({ log: l });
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
app.get('/api/materials', auth, (req, res) => {
  const { stage, subject, kind, q } = req.query;
  const needle = String(q || '').toLowerCase();
  const rows = db.materials
    .filter((m) => (!stage || m.stage === stage) && (!subject || m.subjectId === subject) && (!kind || m.kind === kind) && (!needle || m.title.toLowerCase().includes(needle)))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((m) => ({ ...m, uploaderSrn: undefined, mine: m.uploaderSrn === req.user.srn }));
  res.json({ rows });
});
app.post('/api/materials', auth, express.raw({ type: 'application/pdf', limit: MAX_UPLOAD }), (req, res) => {
  const h = (k) => decodeURIComponent(String(req.headers[k] || ''));
  const title = h('x-title').trim().slice(0, 140);
  const subjectId = h('x-subject'), kind = h('x-kind'), attempt = h('x-attempt').trim().slice(0, 40);
  const subj = CATALOG.subject(subjectId);
  if (!Buffer.isBuffer(req.body) || req.body.length < 5 || req.body.slice(0, 5).toString() !== '%PDF-') return res.status(400).json({ error: 'Please upload a PDF file.' });
  if (!title) return res.status(400).json({ error: 'Give the file a title.' });
  if (!subj) return res.status(400).json({ error: 'Choose a subject.' });
  if (!CATALOG.MATERIAL_KINDS[kind]) return res.status(400).json({ error: 'Choose a type.' });
  const id = uid(9);
  fs.writeFileSync(path.join(UPLOAD_DIR, id + '.pdf'), req.body);
  const m = { id, title, stage: subj.stage, subjectId: subj.id, kind, attempt, size: req.body.length, uploader: req.user.name, uploaderSrn: req.user.srn, createdAt: Date.now(), downloads: 0 };
  db.materials.push(m); save();
  res.json({ material: { ...m, uploaderSrn: undefined, mine: true } });
});
app.get('/api/materials/:id/file', auth, (req, res) => {
  const m = db.materials.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).send('Not found');
  if (req.query.download) { m.downloads++; save(); }
  const fname = m.title.replace(/[^\w\-. ]+/g, '').trim().slice(0, 80) || 'document';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${fname}.pdf"`);
  res.sendFile(path.join(UPLOAD_DIR, m.id + '.pdf'));
});
app.delete('/api/materials/:id', auth, (req, res) => {
  const i = db.materials.findIndex((x) => x.id === req.params.id && x.uploaderSrn === req.user.srn);
  if (i < 0) return res.status(404).json({ error: 'Not found' });
  const [m] = db.materials.splice(i, 1); save();
  fs.rm(path.join(UPLOAD_DIR, m.id + '.pdf'), () => {});
  res.json({ ok: true });
});
app.use((err, _req, res, next) => {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'File is too large (max 30 MB).' });
  next(err);
});

// ---------------------------------------------------------------- sockets
io.use((socket, next) => {
  const u = userFromCookie(socket.handshake.headers.cookie);
  if (!u) return next(new Error('unauthorized'));
  socket.data.user = u; next();
});

const roomUsers = (room) => Object.values(live).filter((u) => u.room === room);
const peerInfo = (u) => ({ id: u.id, name: u.name, studying: u.counting, mic: u.mic, cam: u.cam, inSession: !!u.session });
const emitPeer = (u) => io.to(u.room).emit('peer-updated', peerInfo(u));
const sessionInfo = (u) => u.session && { state: u.session.state, start: u.session.start, verified: Math.floor(u.session.verified + (u.counting && u.since ? (Date.now() - u.since) / 1000 : 0)) };

function writeLog(u, progress, auto) {
  const s = u.session; if (!s) return null;
  bank(u);
  const log = {
    id: uid(8), srn: u.srn, subjectId: u.subjectId, roomId: u.room,
    start: s.start, end: s.end || Date.now(), verifiedSec: Math.round(s.verified),
    ...cleanProgress(progress || {}), auto: !!auto,
  };
  log.durationSec = Math.round((log.end - log.start) / 1000);
  db.logs.push(log); save();
  u.session = null; recount(u);
  return log;
}

io.on('connection', (socket) => {
  const user = socket.data.user;

  socket.on('join', ({ room }, ack) => {
    const info = CATALOG.parseRoom(room);
    if (!info) return ack && ack({ error: 'Unknown room' });
    roomBoards[room] = roomBoards[room] || { topic: '', board: {} };
    const u = { id: socket.id, srn: user.srn, name: user.name, room, subjectId: info.subject.id, type: info.type, mic: true, cam: true, present: false, counting: false, since: null, session: null };
    const others = roomUsers(room).map(peerInfo);
    live[socket.id] = u;
    socket.join(room);
    const d = db.days[user.srn]?.[today()];
    ack && ack({
      self: peerInfo(u), user: publicUser(user), peers: others, room: { id: room, type: info.type, subject: info.subject },
      topic: roomBoards[room].topic, board: Object.values(roomBoards[room].board),
      pointsPerHour: POINTS_PER_HOUR, todaySeconds: Math.round(d?.seconds || 0),
    });
    socket.to(room).emit('peer-joined', peerInfo(u));
    io.to(room).emit('system', `${u.name} joined the room`);
  });

  // ---- WebRTC signalling (mesh)
  socket.on('signal', ({ to, data }) => { if (live[to] && live[socket.id] && live[to].room === live[socket.id].room) io.to(to).emit('signal', { from: socket.id, data }); });

  socket.on('media-state', ({ mic, cam }) => {
    const u = live[socket.id]; if (!u) return;
    u.mic = !!mic; u.cam = !!cam; emitPeer(u);
  });

  // ---- presence from the in-browser face detector
  socket.on('presence', (present) => {
    const u = live[socket.id]; if (!u) return;
    u.present = !!present;
    if (recount(u)) emitPeer(u);
    socket.emit('session', sessionInfo(u));
  });

  // ---- study sessions: start -> (stop -> log | resume)
  socket.on('session-start', (_, ack) => {
    const u = live[socket.id]; if (!u || u.type !== 'study') return ack && ack({ error: 'Sessions run in study rooms' });
    if (!u.session) u.session = { start: Date.now(), verified: 0, state: 'active' };
    u.session.state = 'active'; u.session.end = null;
    recount(u); emitPeer(u);
    ack && ack({ session: sessionInfo(u) });
  });
  socket.on('session-stop', (_, ack) => {
    const u = live[socket.id]; if (!u?.session) return ack && ack({ error: 'No active session' });
    bank(u); u.session.state = 'stopped'; u.session.end = Date.now();
    recount(u); emitPeer(u);
    ack && ack({ session: sessionInfo(u) });
  });
  socket.on('session-log', (progress, ack) => {
    const u = live[socket.id]; if (!u?.session) return ack && ack({ error: 'No session to log' });
    if (u.session.state === 'active') { bank(u); u.session.end = Date.now(); }
    const log = writeLog(u, progress, false);
    emitPeer(u);
    ack && ack({ log });
  });

  // ---- chat & topic
  socket.on('chat', (text) => {
    const u = live[socket.id]; if (!u) return;
    text = String(text || '').slice(0, 2000).trim(); if (!text) return;
    io.to(u.room).emit('chat', { name: u.name, id: u.id, text, ts: Date.now() });
  });
  socket.on('topic', (topic) => {
    const u = live[socket.id]; if (!u) return;
    roomBoards[u.room].topic = String(topic || '').slice(0, 120);
    io.to(u.room).emit('topic', { topic: roomBoards[u.room].topic, by: u.name });
  });

  // ---- whiteboard sync: element-level, highest version wins
  socket.on('board', (elements) => {
    const u = live[socket.id]; if (!u || !Array.isArray(elements)) return;
    const board = roomBoards[u.room].board;
    const changed = [];
    for (const el of elements) {
      if (!el || !el.id) continue;
      const cur = board[el.id];
      if (!cur || el.version > cur.version || (el.version === cur.version && el.versionNonce < cur.versionNonce)) { board[el.id] = el; changed.push(el); }
    }
    if (changed.length) socket.to(u.room).emit('board', changed);
  });
  socket.on('pointer', (p) => {
    const u = live[socket.id]; if (!u) return;
    socket.to(u.room).emit('pointer', { id: u.id, name: u.name, ...p });
  });

  socket.on('disconnect', () => {
    const u = live[socket.id]; if (!u) return;
    if (u.session) writeLog(u, { progress: '' }, true); // left without logging: keep the session, mark it auto-ended
    bank(u);
    delete live[socket.id];
    io.to(u.room).emit('peer-left', u.id);
    io.to(u.room).emit('system', `${u.name} left the room`);
    if (!roomUsers(u.room).length) setTimeout(() => { if (!roomUsers(u.room).length) delete roomBoards[u.room]; }, 1000 * 60 * 60 * 6);
  });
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
  return 'Focus AI is not configured on this server (set GEMINI_API_KEY in .env), so I can only share general study tips. Try the latest ICAI RTPs and MTPs from the Materials tab.';
}

server.listen(PORT, () => console.log(`FocusLock running on http://localhost:${PORT} · AI coach: ${GEMINI_KEY ? 'Gemini (' + GEMINI_MODELS[0] + ')' : 'offline tips'}`));
