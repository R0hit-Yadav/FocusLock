// FocusLock room transport: a small Socket.IO-style object (emit / on) built on Supabase Realtime
// (broadcast + presence) and the FocusLock API. Peer-to-peer traffic (WebRTC signalling, chat,
// whiteboard, pointers) is broadcast on the room's channel; the study clock goes to the server.
window.FLRealtime = (() => {
  const BEAT_MS = 15000;

  function connect() {
    const handlers = {};
    const fire = (ev, ...a) => (handlers[ev] || []).forEach((h) => { try { h(...a); } catch (e) { console.error(e); } });
    const clientId = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^\w-]/g, '');
    let room = null, me = null, channel = null, client = null, beatTimer = null, present = false, left = false;
    let peers = {}; // id -> presence payload
    const self = { mic: true, cam: true, studying: false, inSession: false };

    const api = async (url, body) => {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ clientId, ...body }) });
      if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname); throw new Error('unauthorized'); }
      const j = await r.json().catch(() => ({}));
      if (r.status === 410) { fire('disconnect'); setTimeout(() => location.reload(), 1500); }
      return j;
    };
    const send = (event, payload) => channel && channel.send({ type: 'broadcast', event, payload: { ...payload, from: clientId } });
    const info = () => ({ id: clientId, name: me.name, joinedAt: me.joinedAt, ...self });
    const track = () => channel && channel.track(info());
    const earlier = (p) => p.joinedAt < me.joinedAt || (p.joinedAt === me.joinedAt && p.id < clientId);
    const applySession = (r) => {
      if (!r || r.error) return;
      fire('session', r.session);
      const studying = !!r.counting, inSession = !!r.session;
      if (studying !== self.studying || inSession !== self.inSession) {
        self.studying = studying; self.inSession = inSession;
        fire('peer-updated', info()); track();
      }
    };
    const beat = () => api('/api/rooms/beat', { present }).then(applySession).catch(() => {});

    async function join(roomId, ack) {
      room = roomId;
      let res;
      try {
        const r = await fetch('/api/rooms/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: roomId, clientId }) });
        if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname); return; }
        res = await r.json();
      } catch { res = { error: 'Could not join the room' }; }
      if (res.error) return ack({ error: res.error });
      me = res.self;
      client = window.supabase.createClient(res.realtime.url, res.realtime.key, { auth: { persistSession: false, autoRefreshToken: false } });
      channel = client.channel(res.realtime.channel, { config: { presence: { key: clientId }, broadcast: { self: false } } });

      channel.on('broadcast', { event: 'signal' }, ({ payload }) => { if (payload.to === clientId) fire('signal', { from: payload.from, data: payload.data }); });
      channel.on('broadcast', { event: 'chat' }, ({ payload }) => fire('chat', payload.msg));
      channel.on('broadcast', { event: 'topic' }, ({ payload }) => fire('topic', { topic: payload.topic, by: payload.by }));
      channel.on('broadcast', { event: 'board' }, ({ payload }) => fire('board', payload.elements));
      channel.on('broadcast', { event: 'pointer' }, ({ payload }) => fire('pointer', { ...payload.p, id: payload.from, name: peers[payload.from]?.name || '' }));
      // a newcomer asks for the whiteboard; the longest-standing person in the room answers
      channel.on('broadcast', { event: 'board-request' }, ({ payload }) => {
        const others = Object.values(peers).filter((p) => p.id !== payload.from);
        const oldest = [...others, info()].sort((a, b) => a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1))[0];
        if (oldest?.id === clientId) fire('board-request');
      });

      let first = true;
      channel.on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState();
        const next = {};
        for (const [key, metas] of Object.entries(state)) if (key !== clientId && metas[0]) next[key] = metas[0];
        if (first) {
          first = false; peers = next;
          // we call everyone who was here before us; later arrivals call us
          ack({ ...res, self: info(), peers: Object.values(next).filter(earlier) });
          Object.values(next).filter((p) => !earlier(p)).forEach((p) => fire('peer-joined', { ...p, shouldCall: false }));
          return;
        }
        for (const [id, p] of Object.entries(next)) {
          if (!peers[id]) { fire('peer-joined', { ...p, shouldCall: earlier(p) }); fire('system', `${p.name} joined the room`); }
          else if (JSON.stringify(peers[id]) !== JSON.stringify(p)) fire('peer-updated', p);
        }
        for (const [id, p] of Object.entries(peers)) if (!next[id]) { fire('peer-left', id); fire('system', `${p.name} left the room`); }
        peers = next;
      });

      let wasDown = false;
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await track();
          if (wasDown) { wasDown = false; fire('reconnect'); }
          else send('board-request', {});
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') && !left) {
          if (!wasDown) fire('disconnect');
          wasDown = true;
        }
      });
      beatTimer = setInterval(beat, BEAT_MS);
      addEventListener('pagehide', leave);
    }

    function leave() {
      if (left) return;
      left = true;
      clearInterval(beatTimer);
      navigator.sendBeacon?.('/api/rooms/leave', new Blob([JSON.stringify({ clientId })], { type: 'application/json' }));
      try { channel?.untrack(); client?.removeAllChannels(); } catch {}
    }

    const actions = {
      join: ({ room: r }, ack) => join(r, ack || (() => {})),
      signal: ({ to, data }) => send('signal', { to, data }),
      'media-state': ({ mic, cam }) => { self.mic = !!mic; self.cam = !!cam; track(); },
      presence: (on) => { present = !!on; beat(); },
      'session-start': (_, ack) => api('/api/rooms/session', { action: 'start' }).then((r) => { applySession(r); ack && ack(r); }),
      'session-stop': (_, ack) => api('/api/rooms/session', { action: 'stop' }).then((r) => { applySession(r); ack && ack(r); }),
      'session-log': (progress, ack) => api('/api/rooms/session', { action: 'log', progress }).then((r) => { applySession(r); ack && ack(r); }),
      chat: (text) => {
        text = String(text || '').slice(0, 2000).trim(); if (!text) return;
        const msg = { name: me.name, id: clientId, text, ts: Date.now() };
        send('chat', { msg }); fire('chat', msg);
      },
      topic: (topic) => {
        topic = String(topic || '').slice(0, 120);
        fetch('/api/rooms/topic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room, topic }) }).catch(() => {});
        send('topic', { topic, by: me.name }); fire('topic', { topic, by: me.name });
      },
      board: (elements) => {
        // keep each message well under Realtime's payload limit
        let batch = [], size = 0;
        for (const el of elements) {
          const n = JSON.stringify(el).length;
          if (batch.length && size + n > 100000) { send('board', { elements: batch }); batch = []; size = 0; }
          batch.push(el); size += n;
        }
        if (batch.length) send('board', { elements: batch });
      },
      pointer: (p) => send('pointer', { p }),
    };

    return {
      id: clientId,
      on(ev, h) { (handlers[ev] = handlers[ev] || []).push(h); },
      emit(ev, ...a) { actions[ev] && actions[ev](...a); },
      disconnect: leave,
    };
  }

  return { connect };
})();
