// Shared Excalidraw whiteboard, synced element-by-element between the people in the room (Supabase Realtime).
window.Whiteboard = (() => {
  let api = null, socket = null, mounted = false;
  const known = new Map();     // element id -> last version we have seen/sent
  let pending = new Map();     // remote elements received before mount
  const collaborators = new Map();
  let sendTimer = null, lastPointer = 0;

  function init(sock, initial) {
    socket = sock;
    for (const el of initial || []) pending.set(el.id, el);
    socket.on('board', (els) => {
      if (!api) { for (const el of els) mergeInto(pending, el); return; }
      applyRemote(els);
    });
    socket.on('pointer', (p) => {
      collaborators.set(p.id, { pointer: { x: p.x, y: p.y }, button: p.button, username: p.name });
      api && api.updateScene({ collaborators: new Map(collaborators) });
    });
    // someone new joined: send them the whole board
    socket.on('board-request', () => {
      const all = api ? api.getSceneElementsIncludingDeleted() : [...pending.values()];
      if (all.length) socket.emit('board', all);
    });
    socket.on('peer-left', (id) => {
      collaborators.delete(id);
      api && api.updateScene({ collaborators: new Map(collaborators) });
    });
  }

  function mergeInto(map, el) {
    const cur = map.get(el.id);
    if (!cur || el.version > cur.version) map.set(el.id, el);
  }

  function applyRemote(els) {
    const local = new Map(api.getSceneElementsIncludingDeleted().map((e) => [e.id, e]));
    let changed = false;
    for (const el of els) {
      const cur = local.get(el.id);
      if (!cur || el.version > cur.version) { local.set(el.id, el); changed = true; }
      known.set(el.id, Math.max(known.get(el.id) || 0, el.version));
    }
    if (changed) api.updateScene({ elements: [...local.values()] });
  }

  function onChange() {
    if (!api) return;
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => {
      const changed = api.getSceneElementsIncludingDeleted().filter((el) => (known.get(el.id) || 0) < el.version);
      if (!changed.length) return;
      changed.forEach((el) => known.set(el.id, el.version));
      socket.emit('board', changed);
    }, 120);
  }

  function onPointerUpdate({ pointer, button }) {
    const now = Date.now();
    if (now - lastPointer < 60) return;
    lastPointer = now;
    socket.emit('pointer', { x: pointer.x, y: pointer.y, button });
  }

  function mount() {
    if (mounted) return;
    mounted = true;
    const el = document.getElementById('whiteboard');
    const initialElements = [...pending.values()];
    initialElements.forEach((e) => known.set(e.id, e.version));
    pending = new Map();
    const { Excalidraw } = window.ExcalidrawLib;
    const App = () => {
      const [theme, setTheme] = React.useState(window.FLTheme ? FLTheme.get() : 'dark');
      React.useEffect(() => {
        const h = (e) => setTheme(e.detail);
        window.addEventListener('themechange', h);
        return () => window.removeEventListener('themechange', h);
      }, []);
      return React.createElement(Excalidraw, {
        theme,
        initialData: { elements: initialElements, appState: { viewBackgroundColor: '#ffffff' } },
        excalidrawAPI: (a) => {
          api = a; window.__wb = a;
          document.getElementById('wbLoading')?.remove();
        },
        onChange,
        onPointerUpdate,
        UIOptions: { canvasActions: { loadScene: false, toggleTheme: false } },
      });
    };
    ReactDOM.createRoot(el).render(React.createElement(App));
  }

  return { init, mount };
})();
