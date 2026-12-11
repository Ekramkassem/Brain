'use strict';

const { redactSecrets } = require('./config.cjs');

class BrainApiError extends Error {
  constructor(message, { status = 500, endpoint = '', code = 'BRAIN_API_ERROR', details = null } = {}) {
    super(message);
    this.name = 'BrainApiError';
    this.status = status;
    this.endpoint = endpoint;
    this.code = code;
    this.details = details;
  }
}

function combineSignals(externalSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;

  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`BRAIN request timed out after ${timeoutMs}ms`));
      }, timeoutMs)
    : null;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason || new Error('Request cancelled by caller'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup() {
      if (timer) clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };
}

class BrainClient {
  constructor(config) {
    this.config = config;
    this.baseUrl = config.brainBaseUrl;
    this.sessionCache = new Map(); // date -> { fetchedAt, data }
    this.knownSecrets = [config.authToken, process.env.DATABENTO_API_KEY].filter(Boolean);
  }

  _buildUrl(apiPath) {
    if (!String(apiPath).startsWith('/api/')) {
      throw new BrainApiError(`Blocked non-API path: ${apiPath}`, { status: 400, code: 'INVALID_ENDPOINT' });
    }
    return `${this.baseUrl}${apiPath}`;
  }

  async request(method, apiPath, { body = undefined, timeoutMs = null, signal = undefined } = {}) {
    const url = this._buildUrl(apiPath);
    const effectiveTimeout = timeoutMs ?? this.config.requestTimeoutMs;
    const { signal: mergedSignal, wasTimedOut, cleanup } = combineSignals(signal, effectiveTimeout);

    try {
      const headers = { Accept: 'application/json' };
      const init = { method, headers, signal: mergedSignal };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }

      const resp = await fetch(url, init);
      const rawText = await resp.text();
      let parsed = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { raw: rawText.slice(0, 500) };
        }
      }

      if (!resp.ok) {
        const msg = parsed?.error || `BRAIN HTTP ${resp.status} on ${method} ${apiPath}`;
        throw new BrainApiError(redactSecrets(msg, this.knownSecrets), {
          status: resp.status,
          endpoint: apiPath,
          code: resp.status === 404 ? 'NOT_FOUND' : 'BRAIN_HTTP_ERROR',
          details: parsed && typeof parsed === 'object' ? { error: parsed.error } : null
        });
      }

      return parsed;
    } catch (err) {
      if (err instanceof BrainApiError) throw err;
      if (wasTimedOut()) {
        throw new BrainApiError(`BRAIN backend timed out after ${effectiveTimeout}ms on ${method} ${apiPath}`, {
          status: 504,
          endpoint: apiPath,
          code: 'TIMEOUT'
        });
      }
      if (signal?.aborted || err?.name === 'AbortError') {
        throw new BrainApiError(`Request cancelled on ${method} ${apiPath}`, {
          status: 499,
          endpoint: apiPath,
          code: 'CANCELLED'
        });
      }
      throw new BrainApiError(
        redactSecrets(`Unable to reach BRAIN backend (${this.baseUrl}): ${err?.message || err}`, this.knownSecrets),
        { status: 503, endpoint: apiPath, code: 'BRAIN_UNREACHABLE' }
      );
    } finally {
      cleanup();
    }
  }

  getHealth(opts) { return this.request('GET', '/api/health', opts); }
  getLiveStatus(opts) { return this.request('GET', '/api/live/status', opts); }
  getSchema(opts) { return this.request('GET', '/api/schema', opts); }
  listSessions(opts) { return this.request('GET', '/api/sessions', opts); }
  getPresets(opts) { return this.request('GET', '/api/presets', opts); }
  getSignalLab(opts) { return this.request('GET', '/api/signallab', opts); }
  getLabCatalog(opts) { return this.request('GET', '/api/lab/catalog', opts); }
  listReports(opts) { return this.request('GET', '/api/reports/list', opts); }

  async getSession(date, { bypassCache = false, signal, timeoutMs } = {}) {
    const cleanDate = String(date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      throw new BrainApiError(`Invalid session date "${cleanDate}". Expected YYYY-MM-DD.`, {
        status: 400,
        endpoint: '/api/session/:date',
        code: 'INVALID_DATE'
      });
    }
    const now = Date.now();
    const cached = !bypassCache && this.config.sessionCacheTtlMs > 0 ? this.sessionCache.get(cleanDate) : null;
    if (cached && (now - cached.fetchedAt) < this.config.sessionCacheTtlMs) {
      return cached.data;
    }
    const data = await this.request('GET', `/api/session/${encodeURIComponent(cleanDate)}`, {
      signal,
      timeoutMs: timeoutMs ?? this.config.heavyTimeoutMs
    });
    if (this.config.sessionCacheTtlMs > 0) {
      if (this.sessionCache.size >= this.config.sessionCacheMaxEntries) {
        const oldestKey = this.sessionCache.keys().next().value;
        this.sessionCache.delete(oldestKey);
      }
      this.sessionCache.set(cleanDate, { fetchedAt: now, data });
    }
    return data;
  }

  clearSessionCache(date) {
    if (date) this.sessionCache.delete(date);
    else this.sessionCache.clear();
  }

  runLabMatrix(body, opts = {}) {
    return this.request('POST', '/api/lab/matrix', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.heavyTimeoutMs,
      signal: opts.signal
    });
  }

  runLabDetail(body, opts = {}) {
    return this.request('POST', '/api/lab/detail', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.heavyTimeoutMs,
      signal: opts.signal
    });
  }

  runCustomTest(body, opts = {}) {
    return this.request('POST', '/api/lab/custom-test', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.heavyTimeoutMs,
      signal: opts.signal
    });
  }

  runDiscover(body, opts = {}) {
    return this.request('POST', '/api/lab/discover', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.heavyTimeoutMs,
      signal: opts.signal
    });
  }

  inspectBar(body, opts = {}) {
    return this.request('POST', '/api/lab/inspect-bar', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.requestTimeoutMs,
      signal: opts.signal
    });
  }

  optimizeAddOns(body, opts = {}) {
    return this.request('POST', '/api/lab/optimize-addons', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.heavyTimeoutMs,
      signal: opts.signal
    });
  }

  evaluateChartSignals(body, opts = {}) {
    return this.request('POST', '/api/chart/signals', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.requestTimeoutMs,
      signal: opts.signal
    });
  }

  exportReport(body, opts = {}) {
    return this.request('POST', '/api/reports/export', {
      body,
      timeoutMs: opts.timeoutMs ?? this.config.heavyTimeoutMs,
      signal: opts.signal
    });
  }
}

module.exports = {
  BrainClient,
  BrainApiError
};
