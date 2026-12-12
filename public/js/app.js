// FocusLock app shell: rooms, dashboard, materials, leaderboard, profile.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hue = (s) => [...String(s).toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const avatar = (n, cls = '') => `<span class="avatar ${cls}" style="background:hsl(${hue(n)} 45% 58%)" title="${esc(n)}">${esc((String(n).trim()[0] || '?').toUpperCase())}</span>`;
  const C = window.CATALOG;
  const PAL = [['--brand', '--brand-soft'], ['--sage', '--sage-soft'], ['--honey', '--honey-soft'], ['--pink', '--pink-soft'], ['--sky', '--sky-soft'], ['--brand', '--brand-soft']];
  const subjColor = (s) => { const p = PAL[(s.paper - 1) % PAL.length]; return `--c:var(${p[0]});--cs:var(${p[1]})`; };
  const hm = (sec) => { sec = Math.round(sec || 0); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60); return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`; };
  const hrs = (sec) => (sec / 3600).toFixed(1);
  const dfmt = (ts, o) => new Date(ts).toLocaleString([], o);
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800); }
  async function api(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
    if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.hash); throw new Error('auth'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong');
    return j;
  }
  const openModal = (id) => { $(id).hidden = false; };
  $$('.modal').forEach((m) => {
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) m.hidden = true; });
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $$('.modal').forEach((m) => m.hidden = true); closeReader(); } });

  let me = null, pph = 10;

  // ---------------------------------------------------------------- boot
  (async () => {
    const j = await api('/api/me');
    me = j.user; pph = j.pointsPerHour;
    renderMe();
    roomStage = me.stage; roomGroup = me.group || 'both';
    matStage = me.stage;
    route();
    refreshSide();
    setInterval(refreshSide, 60000);
  })();

  function renderMe() {
    $('#meName').textContent = me.name;
    $('#meStage').textContent = `CA ${C.stage(me.stage).name}${me.group ? ' · ' + C.GROUPS[me.group] : ''}`;
    $('#meAvatar').outerHTML = avatar(me.name).replace('class="avatar ', 'id="meAvatar" class="avatar ');
    const h = new Date().getHours();
    const part = h < 5 ? 'Burning the midnight oil' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    $('#greet').textContent = `${part}, ${me.name.split(' ')[0]} ${h < 5 ? '🌙' : h < 12 ? '☀️' : h < 17 ? '🌤️' : '☕'}`;
  }
  async function refreshSide() {
    try {
      const d = await api('/api/dashboard');
      dash = d;
      $('#sideStreak').textContent = `🔥 ${d.totals.streak} day streak`;
      $('#sideToday').textContent = `${hm(d.totals.today)} studied today`;
      if (current === 'dashboard') renderDashboard();
    } catch {}
  }

  // ---------------------------------------------------------------- router
  let current = null;
  const VIEWS = ['rooms', 'dashboard', 'materials', 'leaderboard'];
  function route() {
    const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'rooms';
    current = v;
    $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'v-' + v));
    $$('[data-view]').forEach((a) => a.classList.toggle('active', a.dataset.view === v));
    document.title = `${{ rooms: 'Study rooms', dashboard: 'My dashboard', materials: 'Materials', leaderboard: 'Leaderboard' }[v]} · FocusLock`;
    window.scrollTo(0, 0);
    Charts.hideTip();
    ({ rooms: loadRooms, dashboard: loadDashboard, materials: loadMaterials, leaderboard: loadLB })[v]();
  }
  addEventListener('hashchange', route);

  // ---------------------------------------------------------------- rooms
  let roomStage, roomGroup, liveRooms = {};
  function renderRooms() {
    $$('#roomStage button').forEach((b) => b.classList.toggle('active', b.dataset.stage === roomStage));
    const hasGroups = C.stage(roomStage).groups.length > 0;
    $('#roomGroup').hidden = !hasGroups;
    $$('#roomGroup button').forEach((b) => b.classList.toggle('active', b.dataset.group === roomGroup));
    const subs = C.subjectsFor(roomStage, hasGroups ? roomGroup : null);
    const groups = hasGroups ? ['g1', 'g2'] : [null];
    const roomBtn = (s, type) => {
      const id = C.roomId(s.id, type), ppl = liveRooms[id] || [];
      const studying = ppl.filter((p) => p.studying).length;
      return `<a class="room-link ${type}" href="/room/${id}">
        <span class="t"><svg class="i"><use href="#i-${type === 'study' ? 'lock' : 'coffee'}"/></svg>${C.ROOM_TYPES[type].name}</span>
        <span class="n">${ppl.length ? `<span class="faces">${ppl.slice(0, 4).map((p) => avatar(p.name)).join('')}</span>${ppl.length} inside${type === 'study' && studying ? ` · ${studying} locked in` : ''}` : (type === 'study' ? 'Quiet. Be the first!' : 'Empty. Drop a doubt!')}</span>
      </a>`;
    };
    $('#subjectList').innerHTML = groups.map((g) => {
      const list = subs.filter((s) => s.group === g);
      if (!list.length) return '';
      return `${g ? `<div class="group-title">${C.GROUPS[g]}</div>` : '<div style="height:12px"></div>'}
      <div class="subjects">${list.map((s) => `
        <article class="card subject">
          <div class="top"><span class="paper" style="${subjColor(s)}"><span>Paper<b>${s.paper}</b></span></span>
            <div><h3>${esc(s.name)}</h3><div class="meta">CA ${C.stage(s.stage).name}${s.group ? ' · ' + C.GROUPS[s.group] : ''}</div></div></div>
          <div class="room-links">${roomBtn(s, 'study')}${roomBtn(s, 'doubt')}</div>
        </article>`).join('')}</div>`;
    }).join('');
    $('#liveNow').textContent = Object.values(liveRooms).reduce((s, a) => s + a.length, 0);
  }
  let roomTimer;
  async function loadRooms() {
    renderRooms();
    const tick = async () => { try { liveRooms = await api('/api/rooms/live'); if (current === 'rooms') renderRooms(); } catch {} };
    tick(); clearInterval(roomTimer); roomTimer = setInterval(() => current === 'rooms' && tick(), 8000);
  }
  $$('#roomStage button').forEach((b) => b.onclick = () => { roomStage = b.dataset.stage; if (roomStage !== me.stage) roomGroup = 'both'; else roomGroup = me.group || 'both'; renderRooms(); });
  $$('#roomGroup button').forEach((b) => b.onclick = () => { roomGroup = b.dataset.group; renderRooms(); });

  // ---------------------------------------------------------------- dashboard
  let dash = null;
  async function loadDashboard() {
    if (dash) renderDashboard();
    try { dash = await api('/api/dashboard'); renderDashboard(); } catch {}
  }
  const stars = (n) => n ? `<span class="stars" aria-label="${n} of 5">${'★'.repeat(n)}<span class="off">${'★'.repeat(5 - n)}</span></span>` : '';
  function renderDashboard() {
    const d = dash, t = d.totals;
    $('#dashSub').textContent = `CA ${C.stage(d.user.stage).name}${d.user.group ? ' · ' + C.GROUPS[d.user.group] : ''} · member since ${dfmt(d.user.createdAt, { month: 'short', year: 'numeric' })}`;
    const tile = (lbl, ic, cls, val, sub) => `<div class="card tile-stat"><span class="lbl"><span class="ico-bubble ${cls}"><svg class="i"><use href="#i-${ic}"/></svg></span>${lbl}</span><span class="val">${val}</span><span class="sub">${sub}</span></div>`;
    const [th, tm] = [Math.floor(t.today / 3600), Math.floor(t.today % 3600 / 60)];
    $('#tiles').innerHTML = [
      tile('Today', 'clock', '', `${th}<small>h</small> ${tm}<small>m</small>`, `${(t.today / 3600 * pph).toFixed(1)} points earned`),
      tile('This week', 'calendar', 'sky', `${hrs(t.week)}<small>hours</small>`, `since Monday`),
      tile('Total study', 'book', 'sage', `${hrs(t.total)}<small>hours</small>`, `${t.activeDays} active days`),
      tile('Points', 'star', 'honey', `${t.points}`, t.rank ? `#${t.rank} of ${t.rankOf} in CA ${C.stage(d.user.stage).name}` : 'Start a session to rank'),
      tile('Streak', 'flame', 'pink', `${t.streak}<small>days</small>`, `best ${t.bestStreak} days · 10+ min a day`),
      tile('Sessions logged', 'edit', '', `${t.sessions}`, `${t.questions} questions solved`),
      tile('Avg. session rating', 'award', 'honey', t.avgRating ? `${t.avgRating}<small>/ 5</small>` : '–', 'from your own notes'),
      tile('Subjects studied', 'layers', 'sky', `${d.subjects.length}`, d.subjects[0] ? `most: ${esc(C.subject(d.subjects[0].id)?.short || '')}` : 'none yet'),
    ].join('');

    // daily columns (30 days)
    const last30 = d.series.slice(-30);
    const active = last30.filter((x) => x.seconds > 0);
    const avg = active.length ? last30.reduce((s, x) => s + x.seconds, 0) / 30 / 3600 : 0;
    const host = $('#chDaily');
    if (!d.series.some((x) => x.seconds > 0)) host.innerHTML = empty('chart', 'No study time yet. Start a session in a study room and your chart grows here.');
    else Charts.columns(host, last30.map((x) => ({
      label: dfmt(x.date + 'T00:00:00', { day: 'numeric', month: 'short' }), value: x.seconds / 3600,
      tip: `${dfmt(x.date + 'T00:00:00', { weekday: 'short', day: 'numeric', month: 'short' })} · <b>${hm(x.seconds)}</b>`,
    })), { fmt: (v) => (v % 1 ? v.toFixed(1) : v) + 'h', refValue: avg || null, refLabel: `30-day avg ${avg.toFixed(1)}h`, labelEvery: 7 });
    $('#dailyTable').innerHTML = `<table class="data-table"><thead><tr><th>Date</th><th class="num">Study time</th><th class="num">Points</th></tr></thead><tbody>${last30.slice().reverse().map((x) => `<tr><td>${dfmt(x.date + 'T00:00:00', { weekday: 'short', day: 'numeric', month: 'short' })}</td><td class="num">${hm(x.seconds)}</td><td class="num">${(x.seconds / 3600 * pph).toFixed(1)}</td></tr>`).join('')}</tbody></table>`;

    // subjects
    if (!d.subjects.length) $('#chSubjects').innerHTML = empty('layers', 'Subject split appears after your first session.');
    else Charts.hbars($('#chSubjects'), d.subjects.slice(0, 8).map((s) => {
      const sub = C.subject(s.id) || { name: s.id, paper: '?' };
      return { name: esc(sub.short || sub.name), sub: `P${sub.paper}`, value: s.seconds, display: hm(s.seconds), tip: `${esc(sub.name)} · <b>${hm(s.seconds)}</b>` };
    }));

    // heatmap
    Charts.heatmap($('#chHeat'), d.series.map((x) => ({ date: x.date, value: x.seconds, tip: `${dfmt(x.date + 'T00:00:00', { weekday: 'short', day: 'numeric', month: 'short' })} · <b>${hm(x.seconds)}</b>` })), [1, 1800, 3600, 7200]);

    // rating trend
    const rated = d.logs.filter((l) => l.rating).slice(0, 20).reverse();
    if (rated.length < 2) $('#chRating').innerHTML = empty('star', 'Rate at least two sessions to see your trend.');
    else Charts.line($('#chRating'), rated.map((l) => ({ label: dfmt(l.start, { day: 'numeric', month: 'short' }), value: l.rating, tip: `${esc(C.subject(l.subjectId)?.short || '')} · ${dfmt(l.start, { day: 'numeric', month: 'short' })} · <b>${l.rating}/5</b>` })));

    // log filter options
    const sel = $('#logSubject'), cur = sel.value;
    const ids = [...new Set(d.logs.map((l) => l.subjectId))];
    sel.innerHTML = '<option value="">All subjects</option>' + ids.map((id) => `<option value="${id}">${esc(C.subject(id)?.name || id)}</option>`).join('');
    sel.value = ids.includes(cur) ? cur : '';
    renderLogs();
  }
  const empty = (ic, text) => `<div class="chart-empty"><svg class="i"><use href="#i-${ic}"/></svg>${text}</div>`;
  function renderLogs() {
    const f = $('#logSubject').value;
    const all = dash.logs.filter((l) => !f || l.subjectId === f);
    const logs = all.slice(0, logLimit);
    $('#logs').innerHTML = logs.map((l) => {
      const s = C.subject(l.subjectId) || { name: l.subjectId, short: '' };
      return `<article class="card log">
        <div class="when"><b>${dfmt(l.start, { day: 'numeric' })}</b><small>${dfmt(l.start, { month: 'short' })}</small></div>
        <div>
          <h4>${esc(l.chapter || s.name)} ${l.completed ? '<span class="tag sage"><svg class="i"><use href="#i-check"/></svg>Completed</span>' : ''}${l.auto ? '<span class="tag honey">No notes</span>' : ''}</h4>
          <div class="meta"><span><svg class="i"><use href="#i-book"/></svg>${esc(s.name)}</span><span><svg class="i"><use href="#i-clock"/></svg>${dfmt(l.start, { hour: '2-digit', minute: '2-digit' })} – ${dfmt(l.end, { hour: '2-digit', minute: '2-digit' })}</span>${l.questions ? `<span><svg class="i"><use href="#i-target"/></svg>${l.questions} questions</span>` : ''}</div>
          ${l.progress ? `<p>${esc(l.progress)}</p>` : ''}
        </div>
        <div class="side-v"><b title="Camera-verified time">${hm(l.verifiedSec)}</b><span class="small muted">of ${hm(l.durationSec)} in session</span>${stars(l.rating)}
          <span style="display:flex;gap:6px;margin-top:4px"><button class="btn btn-ghost btn-xs" data-edit="${l.id}"><svg class="i"><use href="#i-edit"/></svg>Edit</button><button class="btn btn-danger btn-xs" data-del="${l.id}" aria-label="Delete"><svg class="i"><use href="#i-trash"/></svg></button></span>
        </div>
      </article>`;
    }).join('') || `<div class="empty-state"><svg class="i"><use href="#i-edit"/></svg><div>No sessions logged yet</div><p>Open a study room, press <b>Start session</b>, and when you end it you'll note what you covered.</p><a class="btn btn-primary btn-sm" href="#rooms">Go to study rooms</a></div>`;
    if (all.length > logLimit) $('#logs').insertAdjacentHTML('beforeend', `<button class="btn btn-ghost" id="logMore" style="justify-self:center">Show more (${all.length - logLimit} older)</button>`);
  }
  let logLimit = 8;
  $('#logs').addEventListener('click', (e) => { if (e.target.closest('#logMore')) { logLimit += 15; renderLogs(); } });
  $('#logSubject').onchange = () => { logLimit = 8; renderLogs(); };
  $$('.table-toggle').forEach((b) => b.onclick = () => { const t = $('#' + b.dataset.table); t.hidden = !t.hidden; b.textContent = t.hidden ? 'Table' : 'Hide table'; });
  addEventListener('resize', () => { clearTimeout(window._rz); window._rz = setTimeout(() => current === 'dashboard' && dash && renderDashboard(), 200); });

  // rating picker used by the edit modal
  function ratePicker(host, val) {
    host.innerHTML = [1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n <= (val || 0) ? 'on' : ''}">${n}</button>`).join('');
    host.dataset.value = val || '';
    host.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; host.dataset.value = b.dataset.v; $$('button', host).forEach((x) => x.classList.toggle('on', +x.dataset.v <= +b.dataset.v)); };
  }
  let editing = null;
  $('#logs').addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) {
      editing = dash.logs.find((l) => l.id === ed.dataset.edit); const f = $('#logForm');
      $('#logWhen').textContent = `${C.subject(editing.subjectId)?.name} · ${dfmt(editing.start, { dateStyle: 'medium', timeStyle: 'short' })}`;
      f.chapter.value = editing.chapter || ''; f.progress.value = editing.progress || ''; f.questions.value = editing.questions || 0; f.completed.checked = !!editing.completed;
      ratePicker($('.rate', f), editing.rating);
      openModal('#logModal');
    }
    if (del && confirm('Delete this session note? Your study time stays counted.')) {
      await api('/api/logs/' + del.dataset.del, { method: 'DELETE' }); toast('Session note deleted'); loadDashboard();
    }
  });
  $('#logForm').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    await api('/api/logs/' + editing.id, { method: 'PUT', body: JSON.stringify({ chapter: f.chapter.value, progress: f.progress.value, questions: f.questions.value, completed: f.completed.checked, rating: $('.rate', f).dataset.value, focus: editing.focus }) });
    $('#logModal').hidden = true; toast('Session note saved'); loadDashboard();
  };

  // ---------------------------------------------------------------- materials
  let matStage, matSubject = '', matKind = '', matRows = [];
  const kindStyle = { book: ['--sage', '--sage-soft', 'book'], rtp: ['--sky', '--sky-soft', 'file'], mtp: ['--brand', '--brand-soft', 'target'], pyq: ['--honey', '--honey-soft', 'calendar'], notes: ['--pink', '--pink-soft', 'edit'], other: ['--text-2', '--surface-2', 'file'] };
  function fillSelects() {
    $('#matStage').innerHTML = '<option value="">All levels</option>' + C.STAGES.map((s) => `<option value="${s.id}">CA ${s.name}</option>`).join('');
    $('#matStage').value = matStage;
    $('#matSubject').innerHTML = '<option value="">All subjects</option>' + C.SUBJECTS.filter((s) => !matStage || s.stage === matStage).map((s) => `<option value="${s.id}">P${s.paper} · ${esc(s.name)}</option>`).join('');
    $('#matSubject').value = C.SUBJECTS.some((s) => s.id === matSubject && (!matStage || s.stage === matStage)) ? matSubject : (matSubject = '');
  }
  async function loadMaterials() {
    fillSelects();
    $('#official').innerHTML = C.OFFICIAL_LINKS.map((l) => `<a href="${l.url}" target="_blank" rel="noopener"><b>${esc(l.title)}<svg class="i"><use href="#i-external"/></svg></b><span>${esc(l.desc)}</span></a>`).join('');
    const q = new URLSearchParams({ stage: matStage || '', subject: matSubject });
    try { matRows = (await api('/api/materials?' + q)).rows; } catch { return; }
    renderMaterials();
  }
  function renderMaterials() {
    const needle = $('#matQ').value.trim().toLowerCase();
    const base = matRows.filter((m) => !needle || m.title.toLowerCase().includes(needle) || (m.attempt || '').toLowerCase().includes(needle));
    const count = (k) => base.filter((m) => !k || m.kind === k).length;
    $('#matKinds').innerHTML = [['', 'All'], ...Object.entries(C.MATERIAL_KINDS)].map(([k, n]) => `<button class="chip ${matKind === k ? 'active' : ''}" data-kind="${k}">${n}<span class="n">${count(k)}</span></button>`).join('');
    const rows = base.filter((m) => !matKind || m.kind === matKind);
    $('#mats').innerHTML = rows.map((m) => {
      const s = C.subject(m.subjectId) || {}, ks = kindStyle[m.kind] || kindStyle.other;
      return `<article class="card mat">
        <div class="cover" style="--c:var(${ks[0]});--cs:var(${ks[1]})"><span class="tag k" style="background:var(--surface)">${esc(C.MATERIAL_KINDS[m.kind])}</span><svg class="i"><use href="#i-${ks[2]}"/></svg><span class="pg">${(m.size / 1048576).toFixed(1)} MB</span></div>
        <h4 title="${esc(m.title)}">${esc(m.title)}</h4>
        <div class="meta"><span>CA ${esc(C.stage(m.stage)?.name)} · P${s.paper} ${esc(s.short || '')}</span>${m.attempt ? `<span>${esc(m.attempt)}</span>` : ''}<span>by ${esc(m.uploader)}</span><span>${m.downloads} downloads</span></div>
        <div class="acts"><button class="btn btn-soft btn-sm" data-read="${m.id}"><svg class="i"><use href="#i-eye"/></svg>Read</button><a class="btn btn-ghost btn-sm" href="/api/materials/${m.id}/file?download=1"><svg class="i"><use href="#i-download"/></svg>Download</a>${m.mine ? `<button class="btn btn-danger btn-sm" style="flex:0 0 36px;padding:0" data-mdel="${m.id}" aria-label="Delete"><svg class="i"><use href="#i-trash"/></svg></button>` : ''}</div>
      </article>`;
    }).join('') || `<div class="empty-state" style="grid-column:1/-1"><svg class="i"><use href="#i-layers"/></svg><div>Nothing here yet</div><p>Be the first to share ${matKind ? C.MATERIAL_KINDS[matKind].toLowerCase() : 'study material'} for this filter.</p><button class="btn btn-primary btn-sm" data-open-upload><svg class="i"><use href="#i-upload"/></svg>Upload a PDF</button></div>`;
  }
  $('#matStage').onchange = () => { matStage = $('#matStage').value; loadMaterials(); };
  $('#matSubject').onchange = () => { matSubject = $('#matSubject').value; loadMaterials(); };
  $('#matQ').oninput = renderMaterials;
  $('#matKinds').onclick = (e) => { const b = e.target.closest('[data-kind]'); if (!b) return; matKind = b.dataset.kind; renderMaterials(); };
  $('#mats').addEventListener('click', async (e) => {
    const r = e.target.closest('[data-read]'), d = e.target.closest('[data-mdel]');
    if (e.target.closest('[data-open-upload]')) openUpload();
    if (r) { const m = matRows.find((x) => x.id === r.dataset.read); openReader(m); }
    if (d && confirm('Delete this file for everyone?')) { await api('/api/materials/' + d.dataset.mdel, { method: 'DELETE' }); toast('File deleted'); loadMaterials(); }
  });
  function openReader(m) {
    $('#readerTitle').textContent = m.title; $('#readerFrame').src = `/api/materials/${m.id}/file`;
    $('#readerDl').href = `/api/materials/${m.id}/file?download=1`; $('#reader').hidden = false;
  }
  function closeReader() { $('#reader').hidden = true; $('#readerFrame').src = 'about:blank'; }
  $('#readerClose').onclick = closeReader;

  // upload
  let upFile = null;
  function openUpload() {
    upFile = null; $('#dropText').textContent = 'Drop a PDF here or click to choose'; $('#upErr').hidden = true; $('#upProg').hidden = true;
    $('#uploadForm').reset();
    $('#upSubject').innerHTML = C.STAGES.map((st) => `<optgroup label="CA ${st.name}">${C.SUBJECTS.filter((s) => s.stage === st.id).map((s) => `<option value="${s.id}">P${s.paper} · ${esc(s.name)}</option>`).join('')}</optgroup>`).join('');
    $('#upSubject').value = matSubject || C.subjectsFor(me.stage, me.group)[0].id;
    $('#upKind').innerHTML = Object.entries(C.MATERIAL_KINDS).map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
    $('#upKind').value = matKind || 'notes';
    openModal('#uploadModal');
  }
  $('#btnUpload').onclick = openUpload;
  const pick = (f) => {
    if (!f) return;
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { $('#upErr').textContent = 'Please choose a PDF file.'; $('#upErr').hidden = false; return; }
    if (f.size > 30 * 1048576) { $('#upErr').textContent = 'File is too large (max 30 MB).'; $('#upErr').hidden = false; return; }
    upFile = f; $('#upErr').hidden = true; $('#dropText').textContent = `${f.name} · ${(f.size / 1048576).toFixed(1)} MB`;
    if (!$('#upTitle').value) $('#upTitle').value = f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
  };
  $('#upFile').onchange = (e) => pick(e.target.files[0]);
  const drop = $('#drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); pick(e.dataTransfer.files[0]); });
  $('#uploadForm').onsubmit = (e) => {
    e.preventDefault();
    const err = (m) => { $('#upErr').textContent = m; $('#upErr').hidden = false; };
    if (!upFile) return err('Choose a PDF to upload.');
    if (!$('#upTitle').value.trim()) return err('Give the file a title.');
    if (upFile.size > 30 * 1024 * 1024) return err('File is too large (max 30 MB).');
    const meta = { title: $('#upTitle').value.trim(), subject: $('#upSubject').value, kind: $('#upKind').value, attempt: $('#upAttempt').value.trim() };
    const post = async (url, body) => {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Upload failed.');
      return j;
    };
    const fail = (m) => { $('#upBtn').disabled = false; $('#upProg').hidden = true; err(m); };
    $('#upErr').hidden = true; $('#upProg').hidden = false; $('#upBtn').disabled = true;
    $('#upProg span').style.width = '0%';
    // 1) get a signed upload URL, 2) send the PDF straight to storage, 3) list it
    post('/api/materials/upload-url', { ...meta, size: upFile.size }).then((slot) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', slot.signedUrl);
      xhr.setRequestHeader('content-type', 'application/pdf');
      xhr.setRequestHeader('x-upsert', 'false');
      xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) $('#upProg span').style.width = (ev.loaded / ev.total * 100) + '%'; };
      xhr.onerror = () => fail('Upload failed. Check your connection.');
      xhr.onload = async () => {
        if (xhr.status >= 300) return fail('Upload failed. Please try again.');
        try {
          const j = await post('/api/materials', { ...meta, id: slot.id, sig: slot.sig });
          $('#upBtn').disabled = false;
          $('#uploadModal').hidden = true; toast('Uploaded. Thanks for sharing! 📚');
          matStage = j.material.stage; matSubject = ''; matKind = ''; loadMaterials();
        } catch (e) { fail(e.message); }
      };
      xhr.send(upFile);
    }).catch((e) => fail(e.message));
  };

  // ---------------------------------------------------------------- leaderboard
  let lbRange = 'today', lbScope = 'mine', lbTimer;
  async function loadLB() {
    const run = async () => {
      const j = await api(`/api/leaderboard?range=${lbRange}&stage=${lbScope === 'mine' ? me.stage : ''}`);
      $('#lbSub').textContent = `${j.pointsPerHour} points for every verified hour of study${lbScope === 'mine' ? ` · CA ${C.stage(me.stage).name}` : ''}.`;
      $('#lbTable').innerHTML = j.rows.map((r, i) => `
        <li class="${r.key === j.me ? 'me' : ''}">
          <span class="rank ${i < 3 ? 'r' + (i + 1) : ''}">${i + 1}</span>
          <span class="nm">${avatar(r.name)}<span>${esc(r.name)}${r.key === j.me ? ' (you)' : ''}</span>${r.studying ? '<i class="dot on" title="Studying now"></i>' : r.online ? '<i class="dot" title="Online"></i>' : ''}</span>
          <span class="stg"><span class="tag">${esc(C.stage(r.stage)?.name)}</span></span>
          <span class="tm">${hm(r.seconds)}</span>
          <span class="pt">${r.points}<small>pts</small></span>
        </li>`).join('') || '<li class="empty">No study time yet for this period. Start a session and claim #1! 🌱</li>';
    };
    try { await run(); } catch {}
    clearInterval(lbTimer); lbTimer = setInterval(() => current === 'leaderboard' && run().catch(() => {}), 10000);
  }
  $$('#lbRange button').forEach((b) => b.onclick = () => { lbRange = b.dataset.range; $$('#lbRange button').forEach((x) => x.classList.toggle('active', x === b)); loadLB(); });
  $$('#lbScope button').forEach((b) => b.onclick = () => { lbScope = b.dataset.scope; $$('#lbScope button').forEach((x) => x.classList.toggle('active', x === b)); loadLB(); });

  // ---------------------------------------------------------------- profile
  function openProfile() {
    const f = $('#profileForm');
    f.name.value = me.name; f.stage.value = me.stage; f.group.value = me.group || 'both';
    f.current.value = ''; f.next.value = '';
    $('#profGroupF').hidden = me.stage === 'foundation';
    $('#profSrn').innerHTML = `Registration number <b class="mono">${esc(me.srn)}</b> (used to log in, can't be changed)`;
    $('#profErr').hidden = true;
    openModal('#profileModal');
  }
  $('#btnProfile').onclick = openProfile; $('#btnProfileM').onclick = openProfile;
  $('#profileForm').stage.onchange = (e) => { $('#profGroupF').hidden = e.target.value === 'foundation'; };
  $('#profileForm').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target;
    try {
      const j = await api('/api/me', { method: 'PUT', body: JSON.stringify({ name: f.name.value, stage: f.stage.value, group: f.stage.value === 'foundation' ? null : f.group.value }) });
      if (f.next.value) await api('/api/me/password', { method: 'POST', body: JSON.stringify({ current: f.current.value, next: f.next.value }) });
      me = j.user; renderMe(); roomStage = me.stage; roomGroup = me.group || 'both';
      $('#profileModal').hidden = true; toast('Profile saved'); route();
    } catch (err) { $('#profErr').textContent = err.message; $('#profErr').hidden = false; }
  };
  $('#btnLogout').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/'; };
})();
