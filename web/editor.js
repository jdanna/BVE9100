// Web version: loaded into the editor's page (ui/index.html) before the page's own script. scripts/build-web.mjs makes
// the two into dist-web/editor.html, the page that the web version's interface shows in its frame (display and
// keyboard), as the desktop app shows the emulator's own page. The page's fetch() calls to the emulator API go to the
// interface around it (window.bveRequest, desktop/src/web/platform.ts), which has the emulator's worker. A key with Ctrl
// (Cmd on a Mac) that is one of the interface's shortcuts goes to it too, as the desktop's menu takes them first.
(function () {
  let app = null;
  try { if (window.parent !== window && window.parent.bveRequest) app = window.parent; } catch (e) { /* not the web version */ }
  // On its own the page has no emulator: the web version's page has
  if (!app) { location.replace('./'); return; }
  const API = /^\/(screen|key|dial|devices|edits|status|palette)(\/|$)/;
  const NO_BODY = [101, 204, 205, 304];
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin !== location.origin || !API.test(url.pathname)) return realFetch(input, init);
    return app.bveRequest((init.method || 'GET').toUpperCase(), url.pathname, init.body == null ? '' : String(init.body))
      .then((r) => new Response(NO_BODY.includes(r.status) ? null : r.body, { status: r.status, headers: { 'content-type': r.ctype } }));
  };
  window.addEventListener('keydown', (e) => {
    if (app.bveShortcut(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
})();
