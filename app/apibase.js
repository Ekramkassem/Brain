'use strict';

/**
 * Remote API base shim (Google AI Studio / hosted UI mode).
 * Defaults to the configured remote PC tunnel URL when not running on localhost.
 * Override once with:  ?api=https://your-tunnel.ngrok-free.dev   (saved to localStorage)
 * Use local engine:    ?api=local  (or ?api=)
 */
(function () {
  const DEFAULT_API_BASE = 'https://concert-van-startup-northern.trycloudflare.com';
  const isLocalHost = /^(localhost|127\.0\.0\.1)$/i.test(location.hostname);

  try {
    const q = new URLSearchParams(location.search);
    if (q.has('api')) {
      const v = (q.get('api') || '').trim().replace(/\/+$/, '');
      if (!v || v.toLowerCase() === 'local') localStorage.setItem('ofb_apiBase', 'local');
      else localStorage.setItem('ofb_apiBase', v);
    }
  } catch {}

  const stored = (localStorage.getItem('ofb_apiBase') || '').trim().replace(/\/+$/, '');
  let base = stored === 'local'
    ? ''
    : (stored || (isLocalHost ? '' : DEFAULT_API_BASE));

  window.OFB_API_BASE = base;

  // Route through same-origin /_proxy so browser CORS & ngrok interstitial warnings
  // never block JSON API calls or EventSource (/api/live/stream) SSE streams.
  const toProxyUrl = (apiPath) => {
    const qIdx = apiPath.indexOf('?');
    const pathPart = qIdx >= 0 ? apiPath.slice(0, qIdx) : apiPath;
    const queryPart = qIdx >= 0 ? apiPath.slice(qIdx + 1) : '';
    const params = new URLSearchParams(queryPart);
    params.set('__target', base);
    return '/_proxy' + pathPart + '?' + params.toString();
  };

  let remoteFallbackActive = false;
  const triggerLocalFallback = (reason) => {
    if (remoteFallbackActive) return;
    remoteFallbackActive = true;
    window.OFB_REMOTE_FALLBACK_REASON = reason || 'Remote API tunnel unavailable — using built-in engine';
    console.warn('[Brain Studio] ' + window.OFB_REMOTE_FALLBACK_REASON);
  };

  const toLocalApiUrl = (u) => {
    if (typeof u !== 'string') return u;
    if (u.startsWith(location.origin + '/api/')) return u.slice(location.origin.length);
    return u;
  };

  const isApiUrl = (u) => typeof u === 'string' && (u.startsWith('/api/') || u.startsWith(location.origin + '/api/'));

  const rewrite = (u) => {
    if (!base || remoteFallbackActive || typeof u !== 'string') return u;
    if (u.startsWith('/api/')) return toProxyUrl(u);
    if (u.startsWith(location.origin + '/api/')) {
      return toProxyUrl(u.slice(location.origin.length));
    }
    return u;
  };

  const origFetch = window.fetch.bind(window);
  const OrigES = window.EventSource;

  const wrappedFetch = async (input, init) => {
    if (!base || remoteFallbackActive) return origFetch(input, init);

    const rawUrl = typeof input === 'string' ? input : (input instanceof Request ? input.url : null);
    if (!rawUrl || !isApiUrl(rawUrl)) return origFetch(input, init);

    const proxied = rewrite(rawUrl);
    const localUrl = toLocalApiUrl(rawUrl);
    try {
      const res = await origFetch(
        typeof input === 'string' ? proxied : new Request(proxied, input),
        init
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const unavail = res.headers.get('x-ofb-remote-unavailable') === '1';
      const htmlErr = ct.includes('text/html');
      if (unavail || htmlErr) {
        const reason = res.headers.get('x-ofb-remote-reason')
          || `Remote tunnel returned ${res.status} (${ct || 'HTML'}) — switched to built-in engine`;
        triggerLocalFallback(reason);
        return origFetch(typeof input === 'string' ? localUrl : new Request(localUrl, input), init);
      }
      return res;
    } catch (err) {
      triggerLocalFallback(`Remote tunnel unreachable (${err.message}) — switched to built-in engine`);
      return origFetch(typeof input === 'string' ? localUrl : new Request(localUrl, input), init);
    }
  };

  const createEventSource = (url, cfg) => new OrigES(rewrite(url), cfg);

  window.ofbApiUrl = rewrite;
  window.ofbFetch = wrappedFetch;
  window.ofbEventSource = createEventSource;
  window.ofbGetApiBase = () => base;
  window.ofbIsUsingFallback = () => remoteFallbackActive;
  window.ofbSetApiBase = (newUrl) => {
    const clean = String(newUrl || '').trim().replace(/\/+$/, '');
    remoteFallbackActive = false;
    window.OFB_REMOTE_FALLBACK_REASON = '';
    if (!clean || clean.toLowerCase() === 'local') {
      base = '';
      window.OFB_API_BASE = '';
      try { localStorage.setItem('ofb_apiBase', 'local'); } catch {}
    } else {
      base = clean;
      window.OFB_API_BASE = clean;
      try { localStorage.setItem('ofb_apiBase', clean); } catch {}
    }
    return base;
  };

  if (!base) return;

  // Best-effort global shims (some sandboxed iframes expose window.fetch as getter-only).
  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (!desc || desc.writable) {
      window.fetch = wrappedFetch;
    } else if (desc.configurable) {
      Object.defineProperty(window, 'fetch', {
        value: wrappedFetch,
        writable: true,
        configurable: true
      });
    }
  } catch {}

  try {
    const WrappedES = function (url, cfg) {
      return new OrigES(rewrite(url), cfg);
    };
    WrappedES.prototype = OrigES.prototype;
    const desc = Object.getOwnPropertyDescriptor(window, 'EventSource');
    if (!desc || desc.writable) {
      window.EventSource = WrappedES;
    } else if (desc.configurable) {
      Object.defineProperty(window, 'EventSource', {
        value: WrappedES,
        writable: true,
        configurable: true
      });
    }
  } catch {}

  console.info('[Brain Studio] Remote API base:', base);
})();
