'use strict';

const http = require('node:http');
const crypto = require('node:crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { isInitializeRequest } = require('@modelcontextprotocol/sdk/types.js');
const { isLoopbackHost, logStderr } = require('./config.cjs');
const { BrainClient } = require('./brain-client.cjs');
const { ResearchJobManager } = require('./jobs.cjs');
const { registerBrainTools } = require('./tools.cjs');

const MAX_HTTP_BODY_BYTES = 1024 * 1024; // 1 MB
const MAX_HTTP_SESSIONS = 32;
const HTTP_SESSION_IDLE_MS = 30 * 60 * 1000;

function timingSafeTokenMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

function isOriginAllowed(origin, config) {
  if (!origin) return true; // Non-browser MCP clients omit Origin
  if (config.allowedOrigins.length > 0) {
    return config.allowedOrigins.includes(origin);
  }
  if (!config.allowRemote) {
    try {
      const u = new URL(origin);
      return isLoopbackHost(u.hostname);
    } catch {
      return false;
    }
  }
  return false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_HTTP_BODY_BYTES) {
        reject(Object.assign(new Error('Request body exceeds 1MB limit'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined);
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve(undefined);
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON request body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function createBrainMcpServer(config, sharedDeps = {}) {
  const client = sharedDeps.client || new BrainClient(config);
  const jobs = sharedDeps.jobs || new ResearchJobManager(config);

  const server = new McpServer(
    {
      name: config.serverName,
      version: config.serverVersion
    },
    {
      capabilities: {
        tools: {}
      },
      instructions:
        'OrderFlow Brain Studio quantitative research server (brain-mcp). ' +
        'All numbers come from the existing BRAIN engine. Prefer summary tools first, ' +
        'use pagination on bars/trades, check Train (IS) vs Val (OOS) splits and slippage sensitivity, ' +
        'and use async:true for large matrix/discovery/optimization runs. Live order execution is disabled.'
    }
  );

  registerBrainTools(server, { client, jobs, config });
  return { server, client, jobs };
}

async function startStdioServer(config) {
  const { server, jobs } = createBrainMcpServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logStderr('info', 'Started STDIO transport', {
    server: config.serverName,
    version: config.serverVersion,
    brainBaseUrl: config.brainBaseUrl
  });

  const shutdown = async () => {
    jobs.cancelAll();
    try { await server.close(); } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return { server, transport, jobs };
}

async function startHttpServer(config) {
  const client = new BrainClient(config);
  const jobs = new ResearchJobManager(config);
  const sessions = new Map(); // sessionId -> { server, transport, lastSeen }

  const cleanupIdleTimer = setInterval(() => {
    const now = Date.now();
    for (const [sid, entry] of sessions.entries()) {
      if ((now - entry.lastSeen) > HTTP_SESSION_IDLE_MS) {
        sessions.delete(sid);
        entry.transport.close().catch(() => {});
        entry.server.close().catch(() => {});
      }
    }
  }, 60 * 1000);
  cleanupIdleTimer.unref();

  const httpServer = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const origin = req.headers.origin;

    // Origin protection (DNS rebinding guard for local mode, allowlist for remote mode)
    if (origin && !isOriginAllowed(origin, config)) {
      return sendJson(res, 403, { error: 'Origin not allowed' });
    }

    const corsHeaders = origin
      ? {
          'Access-Control-Allow-Origin': origin,
          'Vary': 'Origin',
          'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, mcp-session-id, mcp-protocol-version',
          'Access-Control-Expose-Headers': 'mcp-session-id'
        }
      : {};

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      return res.end();
    }

    // Health endpoint (minimal, secret-free)
    if (url.pathname === '/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        server: config.serverName,
        version: config.serverVersion,
        transport: 'streamable-http',
        activeSessions: sessions.size,
        jobs: jobs.stats()
      }, corsHeaders);
    }

    if (url.pathname !== config.httpPath) {
      return sendJson(res, 404, { error: `Not found. MCP endpoint is ${config.httpPath}` }, corsHeaders);
    }

    // Bearer authentication (mandatory whenever authToken is configured or remote mode enabled)
    if (config.authToken || config.allowRemote || !isLoopbackHost(config.httpHost)) {
      const authHeader = String(req.headers.authorization || '');
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!timingSafeTokenMatch(token, config.authToken)) {
        return sendJson(res, 401, { error: 'Unauthorized: valid Bearer token required' }, {
          ...corsHeaders,
          'WWW-Authenticate': 'Bearer realm="brain-mcp"'
        });
      }
    }

    for (const [k, v] of Object.entries(corsHeaders)) {
      res.setHeader(k, v);
    }

    const sessionIdHeader = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(sessionIdHeader) ? sessionIdHeader[0] : sessionIdHeader;

    try {
      if (req.method === 'POST') {
        const body = await readJsonBody(req);

        if (sessionId && sessions.has(sessionId)) {
          const entry = sessions.get(sessionId);
          entry.lastSeen = Date.now();
          await entry.transport.handleRequest(req, res, body);
          return;
        }

        if (!sessionId && isInitializeRequest(body)) {
          if (sessions.size >= MAX_HTTP_SESSIONS) {
            return sendJson(res, 503, { error: `Max concurrent MCP HTTP sessions (${MAX_HTTP_SESSIONS}) reached` });
          }

          const { server } = createBrainMcpServer(config, { client, jobs });
          let transport;
          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => crypto.randomUUID(),
            onsessioninitialized: newSid => {
              sessions.set(newSid, { server, transport, lastSeen: Date.now() });
            }
          });
          transport.onclose = () => {
            if (transport.sessionId) sessions.delete(transport.sessionId);
            server.close().catch(() => {});
          };

          await server.connect(transport);
          await transport.handleRequest(req, res, body);
          return;
        }

        return sendJson(res, 400, {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Bad Request: missing or unknown mcp-session-id (send initialize first).' },
          id: null
        });
      }

      if (req.method === 'GET' || req.method === 'DELETE') {
        if (!sessionId || !sessions.has(sessionId)) {
          return sendJson(res, 404, { error: 'Unknown or expired mcp-session-id' });
        }
        const entry = sessions.get(sessionId);
        entry.lastSeen = Date.now();
        await entry.transport.handleRequest(req, res);
        if (req.method === 'DELETE') {
          sessions.delete(sessionId);
        }
        return;
      }

      return sendJson(res, 405, { error: 'Method Not Allowed' });
    } catch (err) {
      logStderr('error', 'HTTP request error', { message: err?.message || String(err) });
      if (!res.headersSent) {
        sendJson(res, err?.status || 500, {
          jsonrpc: '2.0',
          error: { code: -32603, message: err?.message || 'Internal server error' },
          id: null
        });
      }
    }
  });

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.httpPort, config.httpHost, () => {
      httpServer.removeListener('error', reject);
      resolve();
    });
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : config.httpPort;
  const endpointUrl = `http://${config.httpHost}:${actualPort}${config.httpPath}`;

  logStderr('info', 'Started Streamable HTTP transport', {
    server: config.serverName,
    version: config.serverVersion,
    endpointUrl,
    brainBaseUrl: config.brainBaseUrl,
    authRequired: Boolean(config.authToken || config.allowRemote),
    allowRemote: config.allowRemote
  });

  const close = async () => {
    clearInterval(cleanupIdleTimer);
    jobs.cancelAll();
    for (const entry of sessions.values()) {
      await entry.transport.close().catch(() => {});
      await entry.server.close().catch(() => {});
    }
    sessions.clear();
    await new Promise(resolve => httpServer.close(() => resolve()));
  };

  return { httpServer, port: actualPort, endpointUrl, jobs, close };
}

module.exports = {
  createBrainMcpServer,
  startStdioServer,
  startHttpServer,
  timingSafeTokenMatch
};
