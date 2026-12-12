// One-off import of the old local data (db.json + uploads/) into Supabase.
// Usage: put SUPABASE_URL and SUPABASE_SECRET_KEY in .env, run supabase/schema.sql, then: node scripts/migrate-json.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
try {
  for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* no .env */ }
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

async function run() {
  const db = JSON.parse(fs.readFileSync(process.argv[2] || path.join(root, 'db.json'), 'utf8'));
  const must = async (label, p) => { const { error } = await p; if (error) throw new Error(`${label}: ${error.message}`); };

  const users = Object.values(db.users || {}).map((u) => ({ srn: u.srn, name: u.name, stage: u.stage, group: u.group || null, salt: u.salt, hash: u.hash, created_at: u.createdAt || Date.now() }));
  if (users.length) await must('users', sb.from('users').upsert(users));

  const time = [];
  for (const [srn, days] of Object.entries(db.days || {})) {
    if (!db.users[srn]) continue;
    for (const [day, d] of Object.entries(days)) for (const [subject_id, seconds] of Object.entries(d.subjects || {})) time.push({ srn, day, subject_id, seconds });
  }
  if (time.length) await must('study_time', sb.from('study_time').upsert(time));

  const logs = (db.logs || []).filter((l) => db.users[l.srn]).map((l) => ({
    id: l.id, srn: l.srn, subject_id: l.subjectId, room_id: l.roomId, start_ms: l.start, end_ms: l.end,
    verified_sec: l.verifiedSec || 0, duration_sec: l.durationSec || 0, chapter: l.chapter || '', progress: l.progress || '',
    rating: l.rating || null, focus: l.focus || null, questions: l.questions || 0, completed: !!l.completed, auto: !!l.auto,
  }));
  if (logs.length) await must('logs', sb.from('logs').upsert(logs));

  let files = 0;
  for (const m of db.materials || []) {
    const file = path.join(root, 'uploads', m.id + '.pdf');
    if (!fs.existsSync(file)) { console.warn('missing file for material', m.id); continue; }
    await must('upload ' + m.id, sb.storage.from('materials').upload(m.id + '.pdf', fs.readFileSync(file), { contentType: 'application/pdf', upsert: true }));
    await must('materials', sb.from('materials').upsert({
      id: m.id, title: m.title, stage: m.stage, subject_id: m.subjectId, kind: m.kind, attempt: m.attempt || '', size: m.size,
      uploader: m.uploader, uploader_srn: db.users[m.uploaderSrn] ? m.uploaderSrn : null, created_at: m.createdAt, downloads: m.downloads || 0,
    }));
    files++;
  }
  console.log(`Imported ${users.length} users, ${time.length} study-time rows, ${logs.length} logs, ${files} PDFs.`);
}
run().catch((e) => { console.error(e.message); process.exit(1); });
