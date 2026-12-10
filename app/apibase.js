'use strict';

/**
 * Remote API base shim (Google AI Studio / hosted UI mode).
 * Set once with:  ?api=https://your-tunnel.trycloudflare.com   (saved to localStorage)
 * Clear with:     ?api=
 * When empty (default / standalone desktop) all requests stay same-origin.
 */
(function () {
  try {
    const q = new URLSearchParams(location.search);
    if (q.has('api')) {
      const v = (q.get('api') || '').trim().replace(/\/+$/, '');
      if (v) localStorage.setItem('ofb_apiBase', v);
      else localStorage.removeItem('ofb_apiBase');
    }
  } catch {}
  const base = (localStorage.getItem('ofb_apiBase') || '').replace(/\/+$/, '');
  window.OFB_API_BASE = base;
  if (!base) return;

  const rewrite = u => (typeof u === 'string' && u.startsWith('/api/') ? base + u : u);

  const origFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (typeof input === 'string') return origFetch(rewrite(input), init);
    if (input instanceof Request && input.url.startsWith(location.origin + '/api/')) {
      return origFetch(new Request(base + input.url.slice(location.origin.length), input), init);
    }
    return origFetch(input, init);
  };

  const OrigES = window.EventSource;
  window.EventSource = function (url, cfg) {
    return new OrigES(rewrite(url), cfg);
  };
  window.EventSource.prototype = OrigES.prototype;
  console.info('[Brain Studio] Remote API base:', base);
})();
