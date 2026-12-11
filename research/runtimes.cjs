'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { AcpClient, validateExecutable } = require('./acp-client.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
const BRAIN_MCP_ENTRY = path.join(REPO_ROOT, 'mcp', 'index.cjs');

const RUNTIME_CATALOG = {
  codex: {
    id: 'codex',
    name: 'OpenAI Codex CLI',
    protocol: 'codex-app-server',
    defaultCommand: 'codex',
    acpArgs: ['app-server'],
    billingModel: 'subscription',
    allowedWorkloads: ['interactive_coding', 'dev_assist'],
    restrictedWorkloads: ['autonomous_quant_research'],
    subscriptionNote: 'Uses your official `codex login` / Sign in with ChatGPT (SIWC) Plus/Pro/Business session for coding & interactive assistance. Autonomous high-volume trading research should use API-billed providers or explicit SIWC-approved flows.',
    installCommand: 'npm i -g @openai/codex',
    updateCommand: 'npm i -g @openai/codex@latest',
    loginCommand: 'codex login',
    siwcQuickstartUrl: 'https://developers.openai.com/siwc/quickstart',
    defaultModels: ['gpt-5.3-codex', 'gpt-5-codex', 'gpt-5', 'o3'],
    supportsReasoningEffort: ['low', 'medium', 'high', 'xhigh']
  },
  antigravity: {
    id: 'antigravity',
    name: 'Google Antigravity (ACP)',
    protocol: 'acp',
    defaultCommand: 'agy',
    acpArgs: ['acp'],
    billingModel: 'subscription',
    allowedWorkloads: ['interactive_coding', 'dev_assist'],
    restrictedWorkloads: ['autonomous_quant_research'],
    subscriptionNote: 'Uses official Google Antigravity CLI (`agy acp`) with Sign in with Google. Consumer Antigravity subscriptions cover interactive coding/dev use inside Antigravity — automated trading research must use Google Gemini API (`@google/genai`) or local open models.',
    installCommand: 'Install Google Antigravity IDE/CLI (`agy`) from antigravity.google',
    updateCommand: 'Update Google Antigravity desktop / CLI to latest release',
    loginCommand: 'Open Antigravity / run `agy` and Sign in with Google',
    defaultModels: ['gemini-4-hydrogen', 'gemini-3.1-pro-preview', 'claude-sonnet-4'],
    supportsThinkingLevels: ['low', 'medium', 'high']
  },
  opencode: {
    id: 'opencode',
    name: 'OpenCode (ACP)',
    protocol: 'acp',
    defaultCommand: 'opencode',
    acpArgs: ['acp'],
    billingModel: 'local_free',
    allowedWorkloads: ['interactive_coding', 'dev_assist', 'quant_research'],
    restrictedWorkloads: [],
    subscriptionNote: 'Open-source coding & research agent speaking standard ACP (`opencode acp`). Honors whatever provider/model you configured inside OpenCode.',
    installCommand: 'npm i -g opencode-ai',
    updateCommand: 'npm i -g opencode-ai@latest',
    loginCommand: 'opencode auth login',
    defaultModels: ['default']
  },
  claude_acp: {
    id: 'claude_acp',
    name: 'Claude Agent (ACP)',
    protocol: 'acp',
    defaultCommand: 'claude-agent-acp',
    acpArgs: [],
    billingModel: 'metered_paid',
    allowedWorkloads: ['interactive_coding', 'dev_assist', 'quant_research'],
    restrictedWorkloads: [],
    subscriptionNote: 'Metered Anthropic API usage via official `@agentclientprotocol/claude-agent-acp` adapter (`ANTHROPIC_API_KEY`). Consumer Claude Pro/Max web subscriptions are NOT claimed as eligible for third-party automation.',
    installCommand: 'npm i -g @agentclientprotocol/claude-agent-acp',
    updateCommand: 'npm i -g @agentclientprotocol/claude-agent-acp@latest',
    loginCommand: 'Set ANTHROPIC_API_KEY on server or run `claude auth login`',
    defaultModels: ['claude-sonnet-4-0', 'claude-3-7-sonnet-latest']
  },
  custom_acp: {
    id: 'custom_acp',
    name: 'Custom Local ACP Agent',
    protocol: 'acp',
    defaultCommand: '',
    acpArgs: [],
    billingModel: 'local_free',
    allowedWorkloads: ['interactive_coding', 'dev_assist', 'quant_research'],
    restrictedWorkloads: [],
    subscriptionNote: 'Any locally installed Agent Client Protocol (ACP) agent speaking newline-delimited JSON-RPC 2.0 over stdio.',
    installCommand: 'Configure local executable path + ACP args below',
    updateCommand: 'Managed by user',
    loginCommand: 'Configured per custom binary',
    defaultModels: ['default']
  }
};

function runQuickCommand(cmd, args = [], { timeoutMs = 4000, env = process.env } = {}) {
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let proc;
    try {
      proc = spawn(cmd, args, {
        shell: false,
        windowsHide: true,
        env,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (err) {
      resolve({ ok: false, code: -1, stdout: '', stderr: err.message });
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { proc.kill('SIGKILL'); } catch {}
      resolve({ ok: false, code: -1, stdout, stderr: stderr || 'Timed out' });
    }, timeoutMs);

    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', d => { if (stdout.length < 4096) stdout += d; });
    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', d => { if (stderr.length < 4096) stderr += d; });
    proc.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, stdout, stderr: err.message });
    });
    proc.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout: stdout.trim(), stderr: stderr.trim() });
    });
  });
}

async function resolveExecutableOnSystem(candidateNames = [], customPath = '') {
  const candidates = [];
  if (customPath && String(customPath).trim()) {
    candidates.push(String(customPath).trim());
  }
  for (const c of candidateNames) {
    if (c && !candidates.includes(c)) candidates.push(c);
  }

  const isWin = process.platform === 'win32';
  const lookupCmd = isWin ? 'where.exe' : 'which';

  for (const cand of candidates) {
    if (!cand) continue;
    try {
      validateExecutable(cand);
    } catch {
      continue;
    }
    if (path.isAbsolute(cand) || cand.includes(path.sep) || cand.includes('/')) {
      if (fs.existsSync(cand)) return cand;
      continue;
    }
    const res = await runQuickCommand(lookupCmd, [cand], { timeoutMs: 2500 });
    if (res.ok && res.stdout) {
      const firstLine = res.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)[0];
      if (firstLine) return firstLine;
    }
  }

  // Standard Windows npm/LocalAppData fallback paths (read-only existence check)
  if (isWin) {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    for (const baseName of candidateNames) {
      const winExtras = [
        path.join(appData, 'npm', `${baseName}.cmd`),
        path.join(appData, 'npm', `${baseName}.exe`),
        path.join(localAppData, 'Programs', 'Antigravity', 'bin', `${baseName}.cmd`),
        path.join(localAppData, 'Programs', 'Antigravity', `${baseName}.exe`),
        path.join(os.homedir(), '.local', 'bin', `${baseName}.exe`)
      ];
      for (const p of winExtras) {
        if (fs.existsSync(p)) return p;
      }
    }
  }

  return null;
}

/**
 * Checks whether Codex CLI official auth metadata exists without reading or exposing tokens.
 */
async function checkCodexStatus(resolvedBin) {
  const authJsonPath = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json');
  const hasAuthFile = fs.existsSync(authJsonPath);
  let cliAuthSummary = null;
  let version = null;
  let authenticated = hasAuthFile;

  if (resolvedBin) {
    const vRes = await runQuickCommand(resolvedBin, ['--version'], { timeoutMs: 3000 });
    if (vRes.ok) version = vRes.stdout.split(/\r?\n/)[0];
    const sRes = await runQuickCommand(resolvedBin, ['login', 'status'], { timeoutMs: 3500 });
    const combined = `${sRes.stdout}\n${sRes.stderr}`.trim();
    if (combined) cliAuthSummary = combined.slice(0, 180);
    if (sRes.ok || /logged in|chatgpt|authenticated|api key/i.test(combined)) {
      authenticated = true;
    } else if (/not logged in|logged out/i.test(combined)) {
      authenticated = false;
    }
  }

  return {
    installed: Boolean(resolvedBin),
    binaryPath: resolvedBin || '',
    version,
    authenticated,
    authMethod: authenticated ? 'codex login (official CLI / SIWC)' : 'Not signed in',
    statusDetail: cliAuthSummary || (authenticated ? 'Official Codex session detected' : 'Run `codex login` in terminal to sign in with ChatGPT Plus/Pro')
  };
}

/**
 * Checks Antigravity CLI (`agy`) presence cleanly without cookie extraction.
 */
async function checkAntigravityStatus(resolvedBin) {
  let version = null;
  if (resolvedBin) {
    const vRes = await runQuickCommand(resolvedBin, ['--version'], { timeoutMs: 3000 });
    if (vRes.ok) version = vRes.stdout.split(/\r?\n/)[0];
  }
  const agyStateDirs = [
    path.join(os.homedir(), '.antigravity'),
    path.join(os.homedir(), '.config', 'antigravity'),
    path.join(process.env.APPDATA || '', 'Antigravity')
  ].filter(Boolean);
  const hasProfileDir = agyStateDirs.some(d => fs.existsSync(d));

  return {
    installed: Boolean(resolvedBin),
    binaryPath: resolvedBin || '',
    version,
    authenticated: Boolean(resolvedBin && hasProfileDir),
    authMethod: 'Official Google Sign-In inside Antigravity (`agy`)',
    statusDetail: resolvedBin
      ? (hasProfileDir ? 'Antigravity CLI detected; verify Google Sign-In inside `agy`.' : 'Antigravity CLI detected; launch Antigravity and sign in with Google.')
      : 'Antigravity CLI (`agy`) not detected on PATH.'
  };
}

async function probeRuntime(runtimeId, { customCommand = '' } = {}) {
  const meta = RUNTIME_CATALOG[runtimeId];
  if (!meta) {
    throw Object.assign(new Error(`Unknown runtime "${runtimeId}"`), { status: 404 });
  }

  const envOverrideMap = {
    codex: process.env.BRAIN_CODEX_BIN,
    antigravity: process.env.BRAIN_ANTIGRAVITY_BIN,
    opencode: process.env.BRAIN_OPENCODE_BIN,
    claude_acp: process.env.BRAIN_CLAUDE_ACP_BIN,
    custom_acp: process.env.BRAIN_CUSTOM_ACP_BIN
  };

  const preferredPath = customCommand || envOverrideMap[runtimeId] || '';
  const candidateNames = runtimeId === 'antigravity'
    ? ['agy', 'antigravity']
    : runtimeId === 'claude_acp'
      ? ['claude-agent-acp', 'claude']
      : meta.defaultCommand
        ? [meta.defaultCommand]
        : [];

  const resolvedBin = await resolveExecutableOnSystem(candidateNames, preferredPath);

  let status;
  if (runtimeId === 'codex') {
    status = await checkCodexStatus(resolvedBin);
  } else if (runtimeId === 'antigravity') {
    status = await checkAntigravityStatus(resolvedBin);
  } else {
    let version = null;
    if (resolvedBin) {
      const vRes = await runQuickCommand(resolvedBin, ['--version'], { timeoutMs: 3000 });
      if (vRes.ok) version = vRes.stdout.split(/\r?\n/)[0];
    }
    const hasAnthKey = runtimeId === 'claude_acp' && Boolean(process.env.ANTHROPIC_API_KEY);
    status = {
      installed: Boolean(resolvedBin),
      binaryPath: resolvedBin || '',
      version,
      authenticated: runtimeId === 'claude_acp' ? (Boolean(resolvedBin) && hasAnthKey) : Boolean(resolvedBin),
      authMethod: runtimeId === 'claude_acp' ? 'ANTHROPIC_API_KEY (metered API)' : 'Runtime-managed provider config',
      statusDetail: resolvedBin
        ? (runtimeId === 'claude_acp' && !hasAnthKey ? 'Binary found; set ANTHROPIC_API_KEY for API execution.' : 'Executable ready')
        : `Executable "${meta.defaultCommand || 'custom'}" not found on PATH.`
    };
  }

  return {
    ...meta,
    ...status,
    checkedAt: Date.now()
  };
}

async function probeAllRuntimes(customPaths = {}) {
  const ids = Object.keys(RUNTIME_CATALOG);
  const results = await Promise.all(
    ids.map(id => probeRuntime(id, { customCommand: customPaths[id] || '' }))
  );
  return results;
}

/**
 * Checks whether a runtime / provider is permitted for the requested workload.
 * Strictly separates interactive coding / dev assistance from autonomous quant research
 * unless explicitly permitted by license/policy.
 */
function checkWorkloadPolicy({ runtimeId, billingModel, allowedWorkloads, workload = 'quant_research', allowRestrictedOverride = false }) {
  const meta = RUNTIME_CATALOG[runtimeId] || null;
  const allowed = Array.isArray(allowedWorkloads) && allowedWorkloads.length
    ? allowedWorkloads
    : (meta?.allowedWorkloads || ['quant_research', 'interactive_coding', 'dev_assist']);

  const normalizedWorkload = workload === 'coding' ? 'interactive_coding' : workload;
  if (allowed.includes(normalizedWorkload) || allowed.includes('*')) {
    return { allowed: true, reason: null };
  }

  if (allowRestrictedOverride) {
    return {
      allowed: true,
      warning: `Runtime "${runtimeId || billingModel}" is flagged for ${allowed.join('/')} workloads; running under explicit user override.`
    };
  }

  return {
    allowed: false,
    reason: `Workload "${normalizedWorkload}" is disabled for ${meta?.name || runtimeId} (${meta?.subscriptionNote || 'subscription scope restricted to interactive coding'}). Use interactive coding mode or select an API/local research model.`
  };
}

/**
 * Executes a single turn through Codex App-Server JSON-RPC (`codex app-server`),
 * supporting model selection, reasoning effort, streaming deltas, cancellation,
 * and brain-mcp server attachment.
 */
async function executeCodexAppServerTurn({
  command,
  args = ['app-server'],
  cwd = REPO_ROOT,
  modelId = 'gpt-5-codex',
  reasoningEffort = 'medium',
  agentRole = 'coding',
  systemPrompt = '',
  prompt = '',
  brainBaseUrl = 'http://127.0.0.1:3000',
  onToken,
  onUpdate,
  signal
}) {
  const client = new AcpClient({
    command,
    args,
    cwd,
    agentRole,
    stripProviderSecrets: true
  });

  await client.connect();
  let textOut = '';
  let usage = null;
  let activeThreadId = null;

  const onNotif = msg => {
    const method = msg.method || '';
    const p = msg.params || {};
    if (method === 'item/agentMessage/delta' || method === 'agent/messageDelta' || method === 'turn/delta') {
      const delta = p.delta || p.text || '';
      if (delta) {
        textOut += delta;
        if (typeof onToken === 'function') onToken(delta);
      }
    } else if (method === 'thread/tokenUsage/updated' || p.usage) {
      usage = p.usage || p.tokenUsage || usage;
    } else if (method === 'session/update') {
      const u = p.update || p;
      if (u?.sessionUpdate === 'agent_message_chunk') {
        const chunk = typeof u.content === 'string' ? u.content : (u.content?.text || '');
        if (chunk) {
          textOut += chunk;
          if (typeof onToken === 'function') onToken(chunk);
        }
      }
    }
    if (typeof onUpdate === 'function') onUpdate({ method, params: p });
  };

  client.on('notification', onNotif);

  try {
    await client.rpcRequest('initialize', {
      clientInfo: { name: 'orderflow-brain-studio', title: 'OrderFlow Brain Studio', version: '1.0.0' },
      capabilities: { experimentalApi: true }
    }, { timeoutMs: 20_000, signal });

    const threadRes = await client.rpcRequest('thread/start', {
      model: modelId || undefined,
      cwd,
      approvalPolicy: agentRole === 'research' ? 'never' : 'on-request',
      sandbox: agentRole === 'research' ? 'read-only' : 'workspace-write',
      config: {
        model_reasoning_effort: reasoningEffort || 'medium',
        mcp_servers: {
          'brain-mcp': {
            command: process.execPath,
            args: [BRAIN_MCP_ENTRY, '--transport', 'stdio', '--brain-url', brainBaseUrl]
          }
        }
      }
    }, { timeoutMs: 25_000, signal });

    activeThreadId = threadRes?.thread?.id || threadRes?.threadId || null;

    const fullInput = systemPrompt
      ? `${systemPrompt}\n\nUser Request:\n${prompt}`
      : String(prompt || '');

    const turnFinished = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Codex turn timed out')), 120_000);
      const onDone = msg => {
        if (msg.method === 'turn/completed' || msg.method === 'codex/event/task_complete') {
          clearTimeout(timer);
          client.off('notification', onDone);
          resolve(msg.params || {});
        } else if (msg.method === 'error' || msg.method === 'turn/failed') {
          clearTimeout(timer);
          client.off('notification', onDone);
          reject(new Error(msg.params?.error?.message || msg.params?.message || 'Codex turn failed'));
        }
      };
      const onAbort = () => {
        clearTimeout(timer);
        client.off('notification', onDone);
        if (activeThreadId) {
          client.rpcRequest('turn/interrupt', { threadId: activeThreadId }, { timeoutMs: 3000 }).catch(() => {});
        }
        reject(new Error('Codex run cancelled by user'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      client.on('notification', onDone);
    });

    const turnStartRes = await client.rpcRequest('turn/start', {
      threadId: activeThreadId,
      input: [{ type: 'text', text: fullInput }],
      effort: reasoningEffort || 'medium'
    }, { timeoutMs: 25_000, signal });

    // Support direct synchronous return in mock/simple servers if turn/start immediately includes content
    if (turnStartRes?.content && !textOut) {
      textOut = String(turnStartRes.content);
      if (typeof onToken === 'function') onToken(textOut);
    } else if (!turnStartRes?.immediateComplete) {
      await turnFinished;
    }

    return {
      content: textOut,
      usage,
      threadId: activeThreadId,
      usedMode: 'native-runtime',
      runtimeId: 'codex'
    };
  } finally {
    client.off('notification', onNotif);
    await client.close().catch(() => {});
  }
}

/**
 * Executes a turn through any standard ACP runtime (`agy acp`, `opencode acp`,
 * `claude-agent-acp`, or a user-configured custom ACP command).
 */
async function executeAcpRuntimeTurn({
  runtimeId,
  command,
  args = [],
  cwd = REPO_ROOT,
  modelId = '',
  thinkingLevel = '',
  agentRole = 'research',
  systemPrompt = '',
  prompt = '',
  brainBaseUrl = 'http://127.0.0.1:3000',
  attachBrainMcp = true,
  onToken,
  onUpdate,
  signal
}) {
  const client = new AcpClient({
    command,
    args,
    cwd,
    agentRole,
    stripProviderSecrets: runtimeId !== 'claude_acp',
    inheritEnvKeys: runtimeId === 'claude_acp' ? ['ANTHROPIC_API_KEY'] : []
  });

  try {
    await client.initialize({ signal });
    const mcpServers = attachBrainMcp ? [{
      name: 'brain-mcp',
      command: process.execPath,
      args: [BRAIN_MCP_ENTRY, '--transport', 'stdio', '--brain-url', brainBaseUrl],
      env: [{ name: 'BRAIN_BASE_URL', value: brainBaseUrl }]
    }] : [];

    const session = await client.sessionNew({ cwd, mcpServers, signal });

    if (modelId && modelId !== 'default') {
      await client.setModel({ sessionId: session.sessionId, modelId, signal }).catch(() => {});
    }
    if (thinkingLevel) {
      await client.setConfigOption({
        sessionId: session.sessionId,
        configId: 'thinking_level',
        value: thinkingLevel,
        signal
      }).catch(() => {});
    }

    const fullPrompt = systemPrompt
      ? `${systemPrompt}\n\n---\nUser Request:\n${prompt}`
      : String(prompt || '');

    const res = await client.prompt({
      sessionId: session.sessionId,
      prompt: fullPrompt,
      onToken,
      onUpdate,
      signal
    });

    return {
      content: res.content,
      thought: res.thought,
      toolCalls: res.toolCalls || [],
      plans: res.plans || [],
      usage: res.usage || null,
      sessionId: res.sessionId,
      usedMode: 'native-runtime',
      runtimeId
    };
  } finally {
    await client.close().catch(() => {});
  }
}

/**
 * Unified entry point for invoking a local/subscription agent runtime turn
 * after enforcing workload & authorization boundaries.
 */
async function runNativeRuntimeTurn(opts) {
  const runtimeId = opts.runtimeId || 'custom_acp';
  const meta = RUNTIME_CATALOG[runtimeId] || RUNTIME_CATALOG.custom_acp;

  const policy = checkWorkloadPolicy({
    runtimeId,
    billingModel: meta.billingModel,
    allowedWorkloads: opts.allowedWorkloads || meta.allowedWorkloads,
    workload: opts.workload || 'quant_research',
    allowRestrictedOverride: Boolean(opts.allowRestrictedOverride)
  });

  if (!policy.allowed) {
    throw Object.assign(new Error(policy.reason), { status: 403, workloadBlocked: true });
  }

  let command = String(opts.command || '').trim();
  if (!command) {
    const probe = await probeRuntime(runtimeId);
    if (!probe.installed || !probe.binaryPath) {
      throw Object.assign(
        new Error(`${meta.name} CLI (${meta.defaultCommand || 'binary'}) is not installed. ${meta.installCommand}`),
        { status: 400 }
      );
    }
    command = probe.binaryPath;
  }

  const args = Array.isArray(opts.args) && opts.args.length ? opts.args : meta.acpArgs;
  const agentRole = opts.workload === 'interactive_coding' || opts.workload === 'dev_assist' || opts.workload === 'coding'
    ? 'coding'
    : 'research';

  if (meta.protocol === 'codex-app-server') {
    return executeCodexAppServerTurn({
      ...opts,
      command,
      args,
      agentRole
    });
  }

  return executeAcpRuntimeTurn({
    ...opts,
    runtimeId,
    command,
    args,
    agentRole
  });
}

module.exports = {
  RUNTIME_CATALOG,
  probeRuntime,
  probeAllRuntimes,
  checkWorkloadPolicy,
  executeCodexAppServerTurn,
  executeAcpRuntimeTurn,
  runNativeRuntimeTurn
};
