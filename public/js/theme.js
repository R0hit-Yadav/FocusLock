// Theme: dark / light, saved in localStorage, defaults to the OS setting.
(() => {
  const KEY = 'fl-theme';
  const saved = localStorage.getItem(KEY);
  const initial = saved || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = initial;
  window.FLTheme = {
    get: () => document.documentElement.dataset.theme,
    set(t) {
      document.documentElement.dataset.theme = t;
      localStorage.setItem(KEY, t);
      window.dispatchEvent(new CustomEvent('themechange', { detail: t }));
    },
    toggle() { this.set(this.get() === 'dark' ? 'light' : 'dark'); },
  };
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-theme-toggle]')) FLTheme.toggle();
  });
})();
