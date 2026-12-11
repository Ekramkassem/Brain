'use strict';

const path = require('node:path');

const SERVER_NAME = 'brain-mcp';
const SERVER_VERSION = '1.0.0';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function parsePositiveInt(val, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (val == null || val === '') return fallback;
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseBool(val, fallback = false) {
  if (val == null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return fallback;
}

function validateBrainUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid BRAIN_BASE_URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`BRAIN_BASE_URL must use http or https protocol (got "${parsed.protocol}")`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return LOOPBACK_HOSTS.has(h);
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--transport' && argv[i + 1]) out.transport = argv[++i];
    else if (a.startsWith('--transport=')) out.transport = a.slice('--transport='.length);
    else if (a === '--brain-url' && argv[i + 1]) out.brainUrl = argv[++i];
    else if (a.startsWith('--brain-url=')) out.brainUrl = a.slice('--brain-url='.length);
    else if (a === '--host' && argv[i + 1]) out.httpHost = argv[++i];
    else if (a.startsWith('--host=')) out.httpHost = a.slice('--host='.length);
    else if (a === '--port' && argv[i + 1]) out.httpPort = argv[++i];
    else if (a.startsWith('--port=')) out.httpPort = a.slice('--port='.length);
    else if (a === '--allow-remote') out.allowRemote = true;
  }
  return out;
}

function loadConfig(overrides = {}, env = process.env, argv = []) {
  const cli = parseCliArgs(argv);
  const defaultPort = env.BRAIN_PORT || env.PORT || '3000';
  const rawBrainUrl = overrides.brainUrl || cli.brainUrl || env.BRAIN_BASE_URL || `http://127.0.0.1:${defaultPort}`;
  const brainBaseUrl = validateBrainUrl(rawBrainUrl);

  const rawTransport = (overrides.transport || cli.transport || env.BRAIN_MCP_TRANSPORT || 'stdio').trim().toLowerCase();
  const transport = rawTransport === 'http' || rawTransport === 'streamable-http' ? 'http' : 'stdio';

  const httpHost = (overrides.httpHost || cli.httpHost || env.BRAIN_MCP_HTTP_HOST || '127.0.0.1').trim();
  const httpPort = parsePositiveInt(overrides.httpPort ?? cli.httpPort ?? env.BRAIN_MCP_HTTP_PORT, 4195, 1, 65535);
  const httpPath = '/' + String(overrides.httpPath || env.BRAIN_MCP_HTTP_PATH || '/mcp').replace(/^\/+/, '');
  const allowRemote = Boolean(overrides.allowRemote ?? cli.allowRemote ?? parseBool(env.BRAIN_MCP_ALLOW_REMOTE, false));
  const authToken = String(overrides.authToken ?? env.BRAIN_MCP_AUTH_TOKEN ?? '').trim();

  const rawOrigins = String(overrides.allowedOrigins ?? env.BRAIN_MCP_ALLOWED_ORIGINS ?? '').trim();
  const allowedOrigins = rawOrigins
    ? rawOrigins.split(',').map(s => s.trim()).filter(Boolean)
    : [];

  if (transport === 'http') {
    const bindingRemote = !isLoopbackHost(httpHost);
    if (bindingRemote && !allowRemote) {
      throw new Error(
        `Refusing to bind MCP HTTP server to non-loopback host "${httpHost}" without BRAIN_MCP_ALLOW_REMOTE=true.`
      );
    }
    if ((allowRemote || bindingRemote) && authToken.length < 24) {
      throw new Error(
        'Remote MCP HTTP access requires BRAIN_MCP_AUTH_TOKEN with at least 24 characters.'
      );
    }
  }

  return {
    serverName: SERVER_NAME,
    serverVersion: SERVER_VERSION,
    repoRoot: path.resolve(__dirname, '..'),
    brainBaseUrl,
    transport,
    httpHost,
    httpPort,
    httpPath,
    allowRemote,
    authToken,
    allowedOrigins,
    requestTimeoutMs: parsePositiveInt(overrides.requestTimeoutMs ?? env.BRAIN_MCP_TIMEOUT_MS, 45000, 1000, 300000),
    heavyTimeoutMs: parsePositiveInt(overrides.heavyTimeoutMs ?? env.BRAIN_MCP_HEAVY_TIMEOUT_MS, 120000, 5000, 600000),
    sessionCacheTtlMs: parsePositiveInt(overrides.sessionCacheTtlMs ?? env.BRAIN_MCP_SESSION_CACHE_TTL_MS, 30000, 0, 300000),
    sessionCacheMaxEntries: parsePositiveInt(overrides.sessionCacheMaxEntries ?? env.BRAIN_MCP_SESSION_CACHE_MAX, 4, 1, 16),
    maxConcurrentJobs: parsePositiveInt(overrides.maxConcurrentJobs ?? env.BRAIN_MCP_MAX_CONCURRENT_JOBS, 2, 1, 8),
    maxStoredJobs: parsePositiveInt(overrides.maxStoredJobs ?? env.BRAIN_MCP_MAX_STORED_JOBS, 50, 5, 200),
    jobTtlMs: parsePositiveInt(overrides.jobTtlMs ?? env.BRAIN_MCP_JOB_TTL_MS, 30 * 60 * 1000, 60000, 24 * 60 * 60 * 1000),
    maxBarsPerQuery: parsePositiveInt(overrides.maxBarsPerQuery ?? env.BRAIN_MCP_MAX_BARS, 200, 10, 500),
    maxTradesPerPage: parsePositiveInt(overrides.maxTradesPerPage ?? env.BRAIN_MCP_MAX_TRADES_PAGE, 50, 5, 200),
    maxCompareStrategies: parsePositiveInt(overrides.maxCompareStrategies ?? env.BRAIN_MCP_MAX_COMPARE, 8, 2, 12),
    maxResponseChars: parsePositiveInt(overrides.maxResponseChars ?? env.BRAIN_MCP_MAX_RESPONSE_CHARS, 24000, 4000, 64000),
    nqPointValueUsd: 20,
    nqTickSize: 0.25,
    brainBuiltInFeePts: 0.25
  };
}

function redactSecrets(text, knownSecrets = []) {
  let out = String(text == null ? '' : text);
  for (const s of knownSecrets) {
    if (s && s.length >= 8) {
      out = out.split(s).join('[REDACTED]');
    }
  }
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
  out = out.replace(/\b(db-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{16,})\b/g, '[REDACTED]');
  return out;
}

function logStderr(level, message, meta) {
  const ts = new Date().toISOString();
  const suffix = meta ? ` ${JSON.stringify(meta)}` : '';
  process.stderr.write(`[${ts}] [brain-mcp] [${level}] ${message}${suffix}\n`);
}

module.exports = {
  SERVER_NAME,
  SERVER_VERSION,
  isLoopbackHost,
  validateBrainUrl,
  parseCliArgs,
  loadConfig,
  redactSecrets,
  logStderr
};
