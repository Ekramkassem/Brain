#!/usr/bin/env node
'use strict';

const { loadConfig, parseCliArgs, logStderr, SERVER_NAME, SERVER_VERSION } = require('./config.cjs');
const { startStdioServer, startHttpServer } = require('./server.cjs');

function printHelp() {
  process.stderr.write(`
${SERVER_NAME} v${SERVER_VERSION} — OrderFlow Brain Studio MCP Server

Usage:
  node mcp/index.cjs [options]

Options:
  --transport <stdio|http>   Transport mode (default: stdio)
  --brain-url <url>          BRAIN backend URL (default: http://127.0.0.1:3000)
  --host <host>              HTTP bind host (default: 127.0.0.1)
  --port <port>              HTTP bind port (default: 4195)
  --allow-remote             Allow non-loopback HTTP bind (requires BRAIN_MCP_AUTH_TOKEN >= 24 chars)
  -h, --help                 Show this help message

Environment Variables:
  BRAIN_BASE_URL             BRAIN backend URL (e.g. http://127.0.0.1:3000 or http://127.0.0.1:4190)
  BRAIN_MCP_TRANSPORT        stdio | http
  BRAIN_MCP_HTTP_HOST        Bind host for HTTP mode (default: 127.0.0.1)
  BRAIN_MCP_HTTP_PORT        Bind port for HTTP mode (default: 4195)
  BRAIN_MCP_HTTP_PATH        MCP endpoint path (default: /mcp)
  BRAIN_MCP_ALLOW_REMOTE     true | false (default: false)
  BRAIN_MCP_AUTH_TOKEN       Bearer token (required for remote HTTP, optional for local HTTP)
  BRAIN_MCP_ALLOWED_ORIGINS  Comma-separated allowed browser Origin URLs for HTTP mode
  BRAIN_MCP_TIMEOUT_MS       Standard API timeout ms (default: 45000)
  BRAIN_MCP_HEAVY_TIMEOUT_MS Heavy backtest/discovery timeout ms (default: 120000)
  BRAIN_MCP_MAX_CONCURRENT_JOBS Max concurrent async jobs (default: 2)
  BRAIN_MCP_MAX_RESPONSE_CHARS  Max response chars for 32K-context LLMs (default: 24000)
`);
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    printHelp();
    process.exit(0);
  }

  let config;
  try {
    config = loadConfig({}, process.env, process.argv.slice(2));
  } catch (err) {
    logStderr('error', `Configuration error: ${err.message}`);
    process.exit(1);
  }

  if (config.transport === 'http') {
    const srv = await startHttpServer(config);
    const shutdown = async () => {
      logStderr('info', 'Shutting down Streamable HTTP server...');
      await srv.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } else {
    await startStdioServer(config);
  }
}

main().catch(err => {
  logStderr('error', `Fatal startup error: ${err?.message || err}`);
  process.exit(1);
});
