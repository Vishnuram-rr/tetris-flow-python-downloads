/** Apply display preferences before styles paint; this never writes player data. */
(() => {
  const root = document.documentElement;
  root.dataset.mobileQuery = '(max-width: 760px), (pointer: coarse)';
  root.classList.toggle('mobile-ui', root.dataset.native === 'android' ||
    window.matchMedia(root.dataset.mobileQuery).matches);
  let theme = 'dark';
  try {
    const saved = JSON.parse(localStorage.getItem('tetris-flow-settings-v1'));
    if (['dark', 'light'].includes(saved?.theme)) theme = saved.theme;
  } catch { /* Blocked/corrupt storage still permits a complete game. */ }
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#edf3fa' : '#0c111d');
})();
