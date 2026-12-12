// FocusLock room client: WebRTC mesh video, chat, Focus AI (Gemini), camera-verified study sessions with
// progress logs, room leaderboard. Rooms are per subject: "<subject>-study" or "<subject>-doubt".
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hue = (s) => [...String(s).toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const initial = (n) => esc((String(n).trim()[0] || '?').toUpperCase());
  const avatar = (name, cls = '') => `<span class="avatar ${cls}" style="background:hsl(${hue(name)} 45% 58%)" title="${esc(name)}">${initial(name)}</span>`;
  const hm = (sec) => { sec = Math.round(sec || 0); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60); return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`; };
  const C = window.CATALOG;
  const roomId = decodeURIComponent(location.pathname.split('/').pop());
  const info = C.parseRoom(roomId);
  const isStudy = info.type === 'study';
  const ICE = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };

  let socket, me, user, camStream = null, screenStream = null, pointsPerHour = 10;
  const peers = {};
  let todaySeconds = 0, studying = false, present = false;
  let session = null; // { state: 'active'|'stopped', start, verified }
  let micOn = true, camOn = true, leaveAfterLog = false;

  // ------------------------------------------------------------ header
  const stageName = C.stage(info.subject.stage).name;
  $('#roomTitle').textContent = `P${info.subject.paper} · ${info.subject.name}`;
  $('#roomSub').innerHTML = `<span class="tag ${isStudy ? 'peach' : 'sage'}">${icon(isStudy ? 'lock' : 'coffee')}${info.typeInfo.name}</span>CA ${stageName}`;
  $('#footRoom').textContent = `${info.subject.short} · ${info.typeInfo.name}`;
  document.title = `${info.subject.short} ${info.typeInfo.name} · FocusLock`;
  $('#timer').hidden = !isStudy; $('#doubtPill').hidden = isStudy;
  const other = C.roomId(info.subject.id, isStudy ? 'doubt' : 'study');
  $('#btnSwitch').href = '/room/' + other;
  $('#btnSwitch').dataset.tip = isStudy ? 'Take a break: doubt room' : 'Back to the study room';
  $('#btnSwitch').innerHTML = icon(isStudy ? 'coffee' : 'lock');
  $('#chatHint').textContent = isStudy ? 'Study room: keep chat short and quiet. Messages are visible to everyone here.' : 'Doubt room: post a question, draw it on the board, or ask Focus AI.';
  $('#botInput').placeholder = isStudy ? 'Ask Focus AI…' : 'Type your doubt…';
  $('#aiIntro').textContent = isStudy
    ? `Quick help for ${info.subject.name}, powered by Google Gemini.`
    : `Doubt solver for ${info.subject.name}. It cites sections and standards and shows workings.`;
  const SUGGEST = isStudy ? [
    ['zap', `Give me the 5 highest-weightage topics in CA ${stageName} ${info.subject.name}.`],
    ['target', 'Quiz me with 3 exam-style questions on our topic. Don\'t show answers until I reply.'],
    ['clock', 'Make a 2-hour study plan for our topic using 50-minute focus blocks.'],
    ['book', 'Summarise our topic as quick revision notes.'],
  ] : [
    ['help', 'Explain our topic simply with an example, then a numerical.'],
    ['file', `What are common mistakes students make in ${info.subject.name} answers?`],
    ['target', 'Give me one ICAI-style question on our topic and check my answer after I reply.'],
    ['book', 'Which sections / standards apply to our topic? List them with one line each.'],
  ];
  $('#suggest').innerHTML = SUGGEST.map(([ic, q]) => `<button data-q="${esc(q)}">${icon(ic)}${esc(q.split('.')[0].replace(/ on our topic|our topic/, 'this topic'))}</button>`).join('');

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2800);
  }

  // ------------------------------------------------------------ start
  start();
  async function start() {
    camStream = await getMedia();
    socket = io();
    socket.on('connect_error', (e) => { if (e.message === 'unauthorized') location.href = '/login?next=' + encodeURIComponent(location.pathname); });
    socket.emit('join', { room: roomId }, (res) => {
      if (res.error) { location.href = '/app#rooms'; return; }
      me = res.self; user = res.user; pointsPerHour = res.pointsPerHour; todaySeconds = res.todaySeconds;
      $('#topic').value = res.topic || '';
      $('#lbRule').textContent = `Earn ${pointsPerHour} points for every verified hour in a study session. Doubt rooms don't count time.`;
      addTile(me.id, me.name, camStream, true);
      if (!camOn) $('#tile-' + me.id).classList.add('camoff');
      if (!micOn) $('#tile-' + me.id).classList.add('muted');
      res.peers.forEach((p) => { peers[p.id] = { info: p }; addTile(p.id, p.name, null, false); updateTile(p); callPeer(p.id); });
      updateTile(me);
      renderPeople();
      Whiteboard.init(socket, res.board);
      if (isStudy) { startFaceTimer(); tickClock(); paintTimer(); }
      if (!isStudy) setTimeout(() => toast('Doubt room: time here is a break and does not count toward points'), 600);
      loadLB();
    });
    wireSocket();
  }

  async function getMedia() {
    try { return await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch (e1) {
      try { const s = await navigator.mediaDevices.getUserMedia({ video: true }); micOn = false; setBtn('#btnMic', false); toast('Microphone not available'); return s; }
      catch (e2) { camOn = false; micOn = false; setBtn('#btnCam', false); setBtn('#btnMic', false); toast(isStudy ? 'Camera blocked: allow camera access to earn study time' : 'Camera not available'); return new MediaStream(); }
    }
  }

  // ------------------------------------------------------------ WebRTC
  function makePC(id) {
    const pc = new RTCPeerConnection(ICE);
    const outVideo = screenStream ? screenStream.getVideoTracks()[0] : camStream.getVideoTracks()[0];
    camStream.getAudioTracks().forEach((t) => pc.addTrack(t, camStream));
    if (outVideo) pc.addTrack(outVideo, camStream);
    pc.onicecandidate = (e) => e.candidate && socket.emit('signal', { to: id, data: { candidate: e.candidate } });
    pc.ontrack = (e) => {
      const tile = document.getElementById('tile-' + id);
      if (tile) { const v = tile.querySelector('video'); if (v.srcObject !== e.streams[0]) v.srcObject = e.streams[0]; }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') toast(`Video with ${peers[id]?.info?.name || 'a peer'} couldn't connect (the network may need a TURN server)`);
    };
    peers[id] = peers[id] || {};
    peers[id].pc = pc;
    return pc;
  }
  async function callPeer(id) {
    const pc = makePC(id);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('signal', { to: id, data: { sdp: pc.localDescription } });
  }
  async function onSignal({ from, data }) {
    let pc = peers[from]?.pc;
    if (data.sdp) {
      if (data.sdp.type === 'offer') {
        if (!pc) pc = makePC(from);
        await pc.setRemoteDescription(data.sdp);
        const ans = await pc.createAnswer();
        await pc.setLocalDescription(ans);
        socket.emit('signal', { to: from, data: { sdp: pc.localDescription } });
        flushIce(from);
      } else if (pc) { await pc.setRemoteDescription(data.sdp); flushIce(from); }
    } else if (data.candidate) {
      if (pc && pc.remoteDescription) pc.addIceCandidate(data.candidate).catch(() => {});
      else { peers[from] = peers[from] || {}; (peers[from].ice = peers[from].ice || []).push(data.candidate); }
    }
  }
  function flushIce(id) {
    const p = peers[id]; if (!p?.ice) return;
    p.ice.forEach((c) => p.pc.addIceCandidate(c).catch(() => {})); p.ice = [];
  }

  // ------------------------------------------------------------ tiles
  function addTile(id, name, stream, isMe) {
    if (document.getElementById('tile-' + id)) return;
    const d = document.createElement('div');
    d.className = 'tile' + (isMe ? ' me' : '');
    d.id = 'tile-' + id;
    d.innerHTML = `<video autoplay playsinline ${isMe ? 'muted' : ''}></video>
      ${avatar(name)}
      <div class="label">${icon('mic-off')}<span class="name">${esc(name)}${isMe ? ' (you)' : ''}</span></div>
      <div class="state away">Away</div>`;
    if (stream) d.querySelector('video').srcObject = stream;
    $('#videos').appendChild(d);
    layoutGrid();
  }
  function updateTile(u) {
    const d = document.getElementById('tile-' + u.id); if (!d) return;
    d.classList.toggle('muted', !u.mic);
    d.classList.toggle('camoff', !u.cam);
    const s = d.querySelector('.state');
    if (!isStudy) { s.textContent = 'On a break'; s.className = 'state doubt'; return; }
    s.textContent = u.studying ? 'Locked in' : u.inSession ? 'Paused' : 'Not in session';
    s.className = 'state ' + (u.studying ? 'on' : 'away');
  }
  function removeTile(id) { document.getElementById('tile-' + id)?.remove(); layoutGrid(); }
  function layoutGrid() {
    const n = $('#videos').children.length;
    const cols = n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
    $('#videos').style.setProperty('--cols', cols);
    $('#videos').style.setProperty('--rows', Math.ceil(n / cols));
  }
  function renderPeople() {
    const names = [me?.name, ...Object.values(peers).map((p) => p.info?.name)].filter(Boolean);
    $('#people').innerHTML = names.slice(0, 4).map((n) => avatar(n)).join('') + (names.length > 4 ? `<span class="avatar more">+${names.length - 4}</span>` : '');
    $('#people').title = `${names.length} in room: ${names.join(', ')}`;
  }

  // ------------------------------------------------------------ socket events
  function wireSocket() {
    socket.on('signal', onSignal);
    socket.on('peer-joined', (p) => { peers[p.id] = { info: p }; addTile(p.id, p.name, null, false); updateTile(p); renderPeople(); toast(`${p.name} joined`); });
    socket.on('peer-updated', (p) => {
      if (me && p.id === me.id) { studying = p.studying; updateTile(p); paintTimer(); return; }
      if (peers[p.id]) peers[p.id].info = p; updateTile(p);
    });
    socket.on('session', (s) => { if (s && session) { session.verified = s.verified; session.state = s.state; } });
    socket.on('peer-left', (id) => { peers[id]?.pc?.close(); delete peers[id]; removeTile(id); renderPeople(); });
    socket.on('chat', addChat);
    socket.on('system', (t) => addSys(t));
    socket.on('topic', ({ topic, by }) => { $('#topic').value = topic; addSys(topic ? `${by} set the topic to “${topic}”` : `${by} cleared the topic`); });
    socket.on('disconnect', () => toast('Connection lost. Reconnecting…'));
    socket.io.on('reconnect', () => location.reload());
  }

  // ------------------------------------------------------------ sessions + face-verified timer
  async function startFaceTimer() {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = camStream;
    v.play().catch(() => {});
    let ready = false;
    try { await faceapi.nets.tinyFaceDetector.loadFromUri('/models'); ready = true; }
    catch (e) { console.error(e); faceError = true; paintTimer(); return; }
    const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.45 });
    let hits = 0, misses = 0;
    const loop = async () => {
      let face = false;
      if (ready && camOn && v.readyState >= 2 && camStream.getVideoTracks()[0]?.readyState === 'live') {
        try { face = !!(await faceapi.detectSingleFace(v, opts)); } catch {}
      }
      if (face) { hits++; misses = 0; } else { misses++; hits = 0; }
      if (!present && hits >= 2) setPresent(true);
      if (present && (misses >= 4 || !camOn)) setPresent(false);
      paintTimer();
      setTimeout(loop, 1000);
    };
    loop();
  }
  let faceError = false;
  function setPresent(on) {
    present = on;
    socket.emit('presence', on);
    if (!on && session?.state === 'active') toast('You left the frame, so your session timer is paused');
  }
  function paintTimer() {
    if (!isStudy) return;
    let kind, text;
    if (faceError) { kind = 'error'; text = 'Face detection failed to load'; }
    else if (!session) { kind = 'idle'; text = 'Not in a session'; }
    else if (session.state === 'stopped') { kind = 'idle'; text = 'Session ended · log it'; }
    else if (studying) { kind = 'on'; text = 'Locked in · timer running'; }
    else { kind = 'away'; text = !camOn ? 'Camera off · paused' : 'No face detected · paused'; }
    $('#timer').className = 'timer ' + kind;
    $('#statusText').textContent = text;
    $('#timer .state-ico').innerHTML = icon(kind === 'on' ? 'lock' : kind === 'error' ? 'x' : kind === 'idle' ? 'clock' : 'pause');
    const secs = session ? session.verified : 0;
    const h = Math.floor(secs / 3600), m = Math.floor(secs % 3600 / 60), s = Math.floor(secs % 60);
    $('#clock').textContent = [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
    $('#myPoints').textContent = (todaySeconds / 3600 * pointsPerHour).toFixed(1);
    const b = $('#btnSession');
    if (!session) { b.className = 'btn btn-good btn-sm'; b.innerHTML = `${icon('play')}<span>Start session</span>`; }
    else { b.className = 'btn btn-danger btn-sm'; b.innerHTML = `${icon('stop')}<span>End session</span>`; }
  }
  function tickClock() {
    setInterval(() => {
      if (studying && session?.state === 'active') { session.verified++; todaySeconds++; }
      paintTimer();
    }, 1000);
  }
  $('#btnSession').onclick = () => {
    if (!session) {
      socket.emit('session-start', null, (r) => {
        if (r.error) return toast(r.error);
        session = r.session; paintTimer();
        toast(camOn ? 'Session started. Stay in frame to earn time ⏱' : 'Session started, but your camera is off: turn it on to earn time');
      });
    } else endSession();
  };
  function endSession() {
    socket.emit('session-stop', null, (r) => {
      if (r.error) return toast(r.error);
      session = r.session; paintTimer();
      const len = (Date.now() - session.start) / 1000;
      $('#sumVerified').textContent = hm(session.verified);
      $('#sumLength').textContent = hm(len);
      $('#sumPoints').textContent = (session.verified / 3600 * pointsPerHour).toFixed(1);
      const f = $('#logForm'); f.reset();
      f.chapter.value = $('#topic').value || '';
      ratePicker($('#rateRating'), 0); ratePicker($('#rateFocus'), 0);
      $('#logModal').hidden = false;
      setTimeout(() => (f.chapter.value ? f.progress : f.chapter).focus(), 50);
    });
  }
  function ratePicker(host, val) {
    host.innerHTML = [1, 2, 3, 4, 5].map((n) => `<button type="button" data-v="${n}" class="${n <= val ? 'on' : ''}">${n}</button>`).join('');
    host.dataset.value = val || '';
    host.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; host.dataset.value = b.dataset.v; host.querySelectorAll('button').forEach((x) => x.classList.toggle('on', +x.dataset.v <= +b.dataset.v)); };
  }
  $('#btnResume').onclick = () => {
    leaveAfterLog = false;
    socket.emit('session-start', null, (r) => { if (r.session) { session = r.session; paintTimer(); } $('#logModal').hidden = true; toast('Session resumed'); });
  };
  $('#logForm').onsubmit = (e) => {
    e.preventDefault(); const f = e.target;
    const progress = { chapter: f.chapter.value, progress: f.progress.value, questions: f.questions.value, completed: f.completed.checked, rating: $('#rateRating').dataset.value, focus: $('#rateFocus').dataset.value };
    socket.emit('session-log', progress, (r) => {
      if (r.error) return toast(r.error);
      session = null; $('#logModal').hidden = true; paintTimer();
      toast(`Logged ${hm(r.log.verifiedSec)} of verified study 🎉`);
      if (leaveAfterLog) leave();
    });
  };
  addEventListener('beforeunload', (e) => { if (session) { e.preventDefault(); e.returnValue = ''; } });
  const nowClock = () => { $('#nowClock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
  nowClock(); setInterval(nowClock, 10000);

  // ------------------------------------------------------------ chat
  let lastChatFrom = null;
  function addChat({ name, id, text, ts }) {
    $('#chatEmpty')?.remove();
    const mine = me && id === me.id;
    const time = new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const d = document.createElement('div');
    d.className = 'msg' + (mine ? ' mine' : '');
    const grouped = lastChatFrom === id;
    d.innerHTML = `${grouped ? '<span style="width:30px;flex:none"></span>' : avatar(name)}
      <div class="body">${grouped ? '' : `<div class="head">${esc(mine ? 'You' : name)}<time>${time}</time></div>`}
      <div class="text ${mine ? '' : 'bubble'}">${linkify(esc(text)).replace(/\n/g, '<br>')}</div></div>`;
    if (grouped) d.style.marginTop = '-8px';
    lastChatFrom = id;
    $('#msgs').appendChild(d); $('#msgs').scrollTop = 1e9;
    if (!mine && !$('#tab-chat').classList.contains('active')) { const b = $('#chatBadge'); b.hidden = false; b.textContent = (+b.textContent || 0) + 1; }
  }
  function addSys(text) {
    $('#chatEmpty')?.remove();
    lastChatFrom = null;
    const d = document.createElement('div'); d.className = 'sys'; d.textContent = text;
    $('#msgs').appendChild(d); $('#msgs').scrollTop = 1e9;
  }
  const linkify = (h) => h.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  function composer(form, input, onSend) {
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; input.style.overflowY = input.scrollHeight > 140 ? 'auto' : 'hidden'; };
    input.addEventListener('input', grow);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    form.onsubmit = (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) return; input.value = ''; grow(); onSend(v); };
  }
  composer($('#chatForm'), $('#chatInput'), (v) => socket?.emit('chat', v));

  // ------------------------------------------------------------ Focus AI (Gemini, streamed)
  fetch('/api/config').then((r) => r.json()).then((c) => {
    $('#aiStatus').classList.toggle('on', c.ai);
    $('#aiStatus').lastChild.textContent = c.ai ? 'Gemini connected' : 'Offline mode: tips only';
  }).catch(() => {});
  const botHistory = [];
  let botBusy = false;
  async function askBot(q) {
    if (botBusy) return;
    botBusy = true; $('#botSend').disabled = true;
    $('#aiHero')?.remove();
    botHistory.push({ role: 'user', content: q });
    addBotMsg(true, esc(q).replace(/\n/g, '<br>'));
    const out = addBotMsg(false, '<span class="typing-dots"><i></i><i></i><i></i></span>');
    let text = '';
    try {
      const r = await fetch('/api/bot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: botHistory, topic: $('#topic').value, room: roomId }) });
      if (!r.ok) throw new Error();
      const reader = r.body.getReader(); const dec = new TextDecoder();
      out.classList.add('caret');
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        out.innerHTML = md(text);
        stickBottom();
      }
      botHistory.push({ role: 'assistant', content: text });
    } catch {
      out.innerHTML = md(text || 'Could not reach Focus AI. Check your connection and try again.');
      if (!text) botHistory.pop();
    }
    out.classList.remove('caret');
    botBusy = false; $('#botSend').disabled = false;
    stickBottom();
  }
  function stickBottom() { const m = $('#botMsgs'); if (m.scrollHeight - m.scrollTop - m.clientHeight < 160) m.scrollTop = 1e9; }
  function addBotMsg(mine, html) {
    const d = document.createElement('div');
    d.className = 'msg' + (mine ? ' mine' : '');
    d.innerHTML = mine
      ? `${avatar(me?.name || 'You')}<div class="body"><div class="text">${html}</div></div>`
      : `<span class="avatar ai-avatar">${icon('sparkles')}</span><div class="body"><div class="head">Focus AI</div><div class="text md">${html}</div></div>`;
    $('#botMsgs').appendChild(d); $('#botMsgs').scrollTop = 1e9;
    return d.querySelector('.text');
  }
  composer($('#botForm'), $('#botInput'), askBot);
  $('#suggest').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) askBot(b.dataset.q); });

  // Small, safe Markdown renderer (input is escaped first). Supports headings, lists, quotes, code, tables.
  function md(src) {
    const inline = (s) => linkify(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    const parts = esc(src).split(/```/);
    let html = '';
    parts.forEach((part, i) => {
      if (i % 2) { html += `<pre><code>${part.replace(/^[\w+-]*\n/, '')}</code></pre>`; return; }
      let list = null, para = [], table = null;
      const flushP = () => { if (para.length) { html += `<p>${inline(para.join('<br>'))}</p>`; para = []; } };
      const flushL = () => { if (list) { html += `</${list}>`; list = null; } };
      const flushT = () => {
        if (!table) return;
        const rows = table.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r));
        const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
        html += `<table><thead><tr>${cells(rows[0]).map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${cells(r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        table = null;
      };
      for (const raw of part.split('\n')) {
        const line = raw.trimEnd();
        let m;
        if (/^\s*\|.*\|\s*$/.test(line)) { flushP(); flushL(); (table = table || []).push(line); continue; }
        flushT();
        if (!line.trim()) { flushP(); flushL(); continue; }
        if ((m = line.match(/^\s*#{1,6}\s+(.*)/))) { flushP(); flushL(); html += `<h4>${inline(m[1])}</h4>`; continue; }
        if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { flushP(); flushL(); html += '<hr>'; continue; }
        if ((m = line.match(/^\s*&gt;\s?(.*)/))) { flushP(); flushL(); html += `<blockquote>${inline(m[1])}</blockquote>`; continue; }
        if ((m = line.match(/^\s*[-*•]\s+(.*)/))) { flushP(); if (list !== 'ul') { flushL(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; continue; }
        if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) { flushP(); if (list !== 'ol') { flushL(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; continue; }
        flushL(); para.push(line);
      }
      flushT(); flushP(); flushL();
    });
    return html;
  }

  // ------------------------------------------------------------ leaderboard (room / my level)
  let lbRange = 'today', lbScope = 'room';
  async function loadLB() {
    try {
      const q = lbScope === 'room' ? `room=${encodeURIComponent(roomId)}` : `stage=${user?.stage || ''}`;
      const j = await (await fetch(`/api/leaderboard?range=${lbRange}&${q}`)).json();
      const max = Math.max(1, ...j.rows.map((r) => r.points));
      $('#lb').innerHTML = j.rows.map((r, i) => `
        <li class="${r.key === j.me ? 'me' : ''}">
          <span class="rank ${i < 3 ? 'r' + (i + 1) : ''}">${i + 1}</span>
          <div class="who">
            <div class="n"><span>${esc(r.name)}</span>${r.studying ? '<i class="dot on" title="Studying now"></i>' : r.online ? '<i class="dot" title="Online"></i>' : ''}</div>
            <div class="bar"><span style="width:${(r.points / max * 100).toFixed(1)}%"></span></div>
            <div class="t">${hm(r.seconds)} studied</div>
          </div>
          <span class="score">${r.points}<small>points</small></span>
        </li>`).join('') || '<li class="empty">No study time yet. Start a session to get on the board!</li>';
    } catch {}
  }
  setInterval(() => $('#tab-board').classList.contains('active') && loadLB(), 8000);
  for (const [id, set] of [['#lbRange', (b) => lbRange = b.dataset.range], ['#lbScope', (b) => lbScope = b.dataset.scope]]) {
    $$(id + ' button').forEach((b) => b.onclick = () => { $$(id + ' button').forEach((x) => x.classList.toggle('active', x === b)); set(b); loadLB(); });
  }

  // ------------------------------------------------------------ tabs, views, topic
  $$('.tabs button').forEach((b) => b.onclick = () => {
    $$('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
    if (b.dataset.tab === 'chat') { $('#chatBadge').hidden = true; $('#chatBadge').textContent = ''; }
    if (b.dataset.tab === 'bot') setTimeout(() => $('#botInput').focus(), 0);
    if (b.dataset.tab === 'board') loadLB();
  });
  $$('#viewSeg button').forEach((b) => b.onclick = () => {
    $$('#viewSeg button').forEach((x) => x.classList.toggle('active', x === b));
    $('#stage').className = 'stage view-' + b.dataset.view;
    if (b.dataset.view !== 'video') Whiteboard.mount();
  });
  $('#topic').onkeydown = (e) => { if (e.key === 'Enter') { socket?.emit('topic', $('#topic').value.trim()); $('#topic').blur(); toast('Topic updated for everyone'); } };
  $('#copyInvite').onclick = () => { navigator.clipboard?.writeText(location.origin + '/room/' + roomId); toast('Room link copied. Friends need a FocusLock account to join.'); };
  $('#btnSidebar').onclick = () => { const hidden = document.body.classList.toggle('no-sidebar'); $('#btnSidebar').classList.toggle('active', !hidden); };
  $('#btnSwitch').addEventListener('click', (e) => { if (session) { e.preventDefault(); toast('End your session first, then take a break'); endSession(); } });

  // ------------------------------------------------------------ controls
  function setBtn(sel, on) { $(sel).classList.toggle('off', !on); }
  function toggleMic() {
    if (!camStream?.getAudioTracks().length) return toast('No microphone available');
    micOn = !micOn; camStream.getAudioTracks().forEach((t) => t.enabled = micOn);
    setBtn('#btnMic', micOn); socket.emit('media-state', { mic: micOn, cam: camOn });
    document.getElementById('tile-' + me.id)?.classList.toggle('muted', !micOn);
    $('#btnMic').dataset.tip = micOn ? 'Mute (M)' : 'Unmute (M)';
  }
  function toggleCam() {
    if (!camStream?.getVideoTracks().length) return toast('No camera available');
    camOn = !camOn; camStream.getVideoTracks().forEach((t) => t.enabled = camOn);
    setBtn('#btnCam', camOn); socket.emit('media-state', { mic: micOn, cam: camOn });
    document.getElementById('tile-' + me.id)?.classList.toggle('camoff', !camOn);
    $('#btnCam').dataset.tip = camOn ? 'Turn camera off (V)' : 'Turn camera on (V)';
  }
  $('#btnMic').onclick = toggleMic;
  $('#btnCam').onclick = toggleCam;
  document.addEventListener('keydown', (e) => {
    if (!me || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest('input, textarea, [contenteditable], .excalidraw, .modal')) return;
    if (e.key === 'm' || e.key === 'M') toggleMic();
    if (e.key === 'v' || e.key === 'V') toggleCam();
  });
  $('#btnScreen').onclick = async () => {
    if (screenStream) return stopShare();
    try {
      screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const track = screenStream.getVideoTracks()[0];
      replaceVideo(track);
      const tile = document.getElementById('tile-' + me.id);
      tile.querySelector('video').srcObject = screenStream; tile.classList.add('sharing');
      $('#btnScreen').classList.add('active');
      track.onended = stopShare;
      toast('Sharing your screen. Your camera still verifies study time.');
    } catch {}
  };
  function stopShare() {
    if (!screenStream) return;
    screenStream.getTracks().forEach((t) => t.stop()); screenStream = null;
    replaceVideo(camStream.getVideoTracks()[0]);
    const tile = document.getElementById('tile-' + me.id);
    tile.querySelector('video').srcObject = camStream; tile.classList.remove('sharing');
    $('#btnScreen').classList.remove('active');
  }
  function replaceVideo(track) {
    Object.values(peers).forEach(({ pc }) => {
      const sender = pc?.getSenders().find((s) => s.track?.kind === 'video');
      sender && sender.replaceTrack(track);
    });
  }
  function leave() {
    camStream?.getTracks().forEach((t) => t.stop());
    screenStream?.getTracks().forEach((t) => t.stop());
    session = null; socket?.disconnect(); location.href = '/app#rooms';
  }
  $('#btnLeave').onclick = () => {
    if (session) { leaveAfterLog = true; toast('Log your session before you go'); endSession(); return; }
    leave();
  };
})();
