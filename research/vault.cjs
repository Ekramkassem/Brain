'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const RESEARCH_DIR = path.join(__dirname, '..', '.brain-research');
const PROVIDERS_FILE = path.join(RESEARCH_DIR, 'providers.json');
const VAULT_KEY_FILE = path.join(RESEARCH_DIR, '.vault.key');

const SENSITIVE_HEADER_RE = /^(authorization|proxy-authorization|x-api-key|api-key|x-auth-token|cookie|set-cookie)$/i;

const CLOUD_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata',
  '100.100.100.200'
]);

const VALID_PROVIDER_TYPES = new Set([
  'openai-compatible',
  'gemini',
  'openai',
  'anthropic',
  'codex',
  'antigravity',
  'opencode',
  'claude_acp',
  'custom_acp'
]);

const RUNTIME_PROVIDER_TYPES = new Set([
  'codex',
  'antigravity',
  'opencode',
  'claude_acp',
  'custom_acp'
]);

const VALID_BILLING_MODELS = new Set([
  'subscription',
  'free_tier',
  'local_free',
  'metered_paid'
]);

/**
 * Built-in catalog of supported local models, free-tier APIs, subscriptions,
 * metered cloud APIs, and ACP runtimes so the UI can scaffold any backend cleanly.
 */
const PROVIDER_PRESETS = [
  {
    presetKey: 'ollama',
    label: 'Ollama (Local)',
    type: 'openai-compatible',
    billingModel: 'local_free',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelId: 'qwen3:32b',
    contextWindow: 32768,
    maxOutputTokens: 2048,
    toolCallingMode: 'auto',
    qualityTier: 'strong',
    speedTier: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  },
  {
    presetKey: 'lmstudio',
    label: 'LM Studio (Local)',
    type: 'openai-compatible',
    billingModel: 'local_free',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'http://127.0.0.1:1234/v1',
    modelId: 'local-model',
    contextWindow: 32768,
    maxOutputTokens: 2048,
    toolCallingMode: 'auto',
    qualityTier: 'strong',
    speedTier: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  },
  {
    presetKey: 'llamacpp',
    label: 'llama.cpp Server (Local)',
    type: 'openai-compatible',
    billingModel: 'local_free',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'http://127.0.0.1:8080/v1',
    modelId: 'default',
    contextWindow: 32768,
    maxOutputTokens: 2048,
    toolCallingMode: 'auto',
    qualityTier: 'standard',
    speedTier: 'fast',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  },
  {
    presetKey: 'vllm',
    label: 'vLLM / Remote OpenAI-Compatible',
    type: 'openai-compatible',
    billingModel: 'local_free',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'http://127.0.0.1:8000/v1',
    modelId: 'Qwen/Qwen3-32B',
    contextWindow: 32768,
    maxOutputTokens: 2048,
    toolCallingMode: 'auto',
    qualityTier: 'strong',
    speedTier: 'fast',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: 'BRAIN_AI_API_KEY'
  },
  {
    presetKey: 'groq',
    label: 'Groq (Fast Free / Tiered)',
    type: 'openai-compatible',
    billingModel: 'free_tier',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'https://api.groq.com/openai/v1',
    modelId: 'llama-3.3-70b-versatile',
    contextWindow: 131072,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'strong',
    speedTier: 'fast',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: 'GROQ_API_KEY'
  },
  {
    presetKey: 'cerebras',
    label: 'Cerebras (Ultra-Fast Inference)',
    type: 'openai-compatible',
    billingModel: 'free_tier',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'https://api.cerebras.ai/v1',
    modelId: 'qwen-3-32b',
    contextWindow: 65536,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'strong',
    speedTier: 'fast',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: 'CEREBRAS_API_KEY'
  },
  {
    presetKey: 'openrouter',
    label: 'OpenRouter (Free / Multi-Model)',
    type: 'openai-compatible',
    billingModel: 'free_tier',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'https://openrouter.ai/api/v1',
    modelId: 'qwen/qwen3-coder:free',
    contextWindow: 131072,
    maxOutputTokens: 4096,
    toolCallingMode: 'auto',
    qualityTier: 'strong',
    speedTier: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: 'OPENROUTER_API_KEY'
  },
  {
    presetKey: 'gemini',
    label: 'Google Gemini API',
    type: 'gemini',
    billingModel: 'free_tier',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'https://generativelanguage.googleapis.com',
    modelId: 'gemini-4-hydrogen',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'frontier',
    speedTier: 'fast',
    pricing: { inputPer1M: 0.10, outputPer1M: 0.40 },
    apiKeyEnvVar: 'GEMINI_API_KEY'
  },
  {
    presetKey: 'openai',
    label: 'OpenAI API (Metered)',
    type: 'openai',
    billingModel: 'metered_paid',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'https://api.openai.com/v1',
    modelId: 'gpt-4o-mini',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'frontier',
    speedTier: 'fast',
    pricing: { inputPer1M: 0.15, outputPer1M: 0.60 },
    apiKeyEnvVar: 'OPENAI_API_KEY'
  },
  {
    presetKey: 'anthropic',
    label: 'Anthropic Claude API (Metered)',
    type: 'anthropic',
    billingModel: 'metered_paid',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: 'https://api.anthropic.com/v1',
    modelId: 'claude-3-7-sonnet-latest',
    contextWindow: 200000,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'frontier',
    speedTier: 'medium',
    pricing: { inputPer1M: 3.00, outputPer1M: 15.00 },
    apiKeyEnvVar: 'ANTHROPIC_API_KEY'
  },
  {
    presetKey: 'codex',
    label: 'OpenAI Codex CLI (ChatGPT Plus/SIWC — Coding)',
    type: 'codex',
    billingModel: 'subscription',
    allowedWorkloads: ['interactive_coding', 'dev_assist'],
    baseUrl: '',
    modelId: 'gpt-5-codex',
    contextWindow: 200000,
    maxOutputTokens: 8192,
    toolCallingMode: 'native',
    qualityTier: 'frontier',
    speedTier: 'medium',
    reasoningEffort: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  },
  {
    presetKey: 'antigravity',
    label: 'Google Antigravity ACP (agy — Interactive Coding)',
    type: 'antigravity',
    billingModel: 'subscription',
    allowedWorkloads: ['interactive_coding', 'dev_assist'],
    baseUrl: '',
    modelId: 'gemini-4-hydrogen',
    contextWindow: 200000,
    maxOutputTokens: 8192,
    toolCallingMode: 'native',
    qualityTier: 'frontier',
    speedTier: 'fast',
    thinkingLevel: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  },
  {
    presetKey: 'opencode',
    label: 'OpenCode ACP Runtime',
    type: 'opencode',
    billingModel: 'local_free',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: '',
    modelId: 'default',
    contextWindow: 128000,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'strong',
    speedTier: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  },
  {
    presetKey: 'claude_acp',
    label: 'Claude Agent ACP (API Key — Metered)',
    type: 'claude_acp',
    billingModel: 'metered_paid',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: '',
    modelId: 'claude-3-7-sonnet-latest',
    contextWindow: 200000,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'frontier',
    speedTier: 'medium',
    pricing: { inputPer1M: 3.00, outputPer1M: 15.00 },
    apiKeyEnvVar: 'ANTHROPIC_API_KEY'
  },
  {
    presetKey: 'custom_acp',
    label: 'Custom Local ACP Agent',
    type: 'custom_acp',
    billingModel: 'local_free',
    allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
    baseUrl: '',
    modelId: 'default',
    contextWindow: 65536,
    maxOutputTokens: 4096,
    toolCallingMode: 'native',
    qualityTier: 'standard',
    speedTier: 'medium',
    pricing: { inputPer1M: 0, outputPer1M: 0 },
    apiKeyEnvVar: ''
  }
];

function ensureResearchDir() {
  fs.mkdirSync(RESEARCH_DIR, { recursive: true });
}

function getVaultMasterKey() {
  ensureResearchDir();
  if (process.env.BRAIN_RESEARCH_VAULT_KEY && process.env.BRAIN_RESEARCH_VAULT_KEY.trim().length >= 16) {
    return crypto.scryptSync(process.env.BRAIN_RESEARCH_VAULT_KEY.trim(), 'brain-research-vault-v1', 32);
  }
  if (!fs.existsSync(VAULT_KEY_FILE)) {
    const raw = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(VAULT_KEY_FILE, raw, { mode: 0o600 });
  }
  const secret = fs.readFileSync(VAULT_KEY_FILE, 'utf8').trim();
  return crypto.scryptSync(secret, 'brain-research-vault-v1', 32);
}

function encryptSecret(plaintext) {
  if (!plaintext) return null;
  const key = getVaultMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: enc.toString('base64')
  };
}

function decryptSecret(blob) {
  if (!blob || !blob.iv || !blob.tag || !blob.ct) return '';
  try {
    const key = getVaultMasterKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(blob.ct, 'base64')),
      decipher.final()
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 6) return '••••••';
  return `••••${s.slice(-4)}`;
}

function validateProviderBaseUrl(rawUrl, { allowEmpty = false } = {}) {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!s) {
    if (allowEmpty) return '';
    throw Object.assign(new Error('Provider API Base URL is required.'), { status: 400 });
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    throw Object.assign(new Error(`Invalid API Base URL: "${s}"`), { status: 400 });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw Object.assign(new Error('API Base URL must use http:// or https://'), { status: 400 });
  }
  const host = u.hostname.toLowerCase();
  if (CLOUD_METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
    throw Object.assign(new Error('Cloud metadata hosts are blocked for security.'), { status: 400 });
  }
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (isLoopback && process.env.BRAIN_ALLOW_LOCAL_LLM_URLS === 'false') {
    throw Object.assign(new Error('Localhost provider URLs are disabled by BRAIN_ALLOW_LOCAL_LLM_URLS=false.'), { status: 400 });
  }
  return s;
}

function sanitizeCustomHeadersInput(headersObj) {
  const out = {};
  if (!headersObj || typeof headersObj !== 'object' || Array.isArray(headersObj)) return out;
  for (const [k, v] of Object.entries(headersObj)) {
    const cleanKey = String(k || '').trim();
    if (!cleanKey || cleanKey.length > 64 || !/^[a-zA-Z0-9-]+$/.test(cleanKey)) continue;
    if (/^(host|content-length|transfer-encoding|connection)$/i.test(cleanKey)) continue;
    const cleanVal = String(v == null ? '' : v).trim();
    if (!cleanVal || cleanVal.length > 1024) continue;
    out[cleanKey] = cleanVal;
  }
  return out;
}

function inferBillingModel(p) {
  if (p.billingModel && VALID_BILLING_MODELS.has(p.billingModel)) return p.billingModel;
  if (p.type === 'codex' || p.type === 'antigravity') return 'subscription';
  if (p.type === 'opencode' || p.type === 'custom_acp') return 'local_free';
  if (p.type === 'openai' || p.type === 'anthropic' || p.type === 'claude_acp') return 'metered_paid';
  if (p.type === 'gemini') return 'free_tier';
  try {
    const u = new URL(p.baseUrl || '');
    const h = u.hostname.toLowerCase();
    if (h === '127.0.0.1' || h === 'localhost' || h === '::1') return 'local_free';
    if (h.includes('groq.com') || h.includes('cerebras.ai') || h.includes('openrouter.ai')) return 'free_tier';
  } catch {}
  return 'local_free';
}

function inferAllowedWorkloads(p) {
  if (Array.isArray(p.allowedWorkloads) && p.allowedWorkloads.length) {
    return p.allowedWorkloads.map(w => String(w));
  }
  if (p.type === 'codex' || p.type === 'antigravity') {
    return ['interactive_coding', 'dev_assist'];
  }
  return ['quant_research', 'interactive_coding', 'dev_assist'];
}

function defaultProvidersState() {
  return {
    activeId: 'local-ollama',
    providers: [
      {
        id: 'local-ollama',
        name: 'Local Model (Ollama / Qwen3)',
        presetKey: 'ollama',
        type: 'openai-compatible',
        baseUrl: (process.env.BRAIN_AI_BASE_URL || 'http://127.0.0.1:11434/v1').replace(/\/+$/, ''),
        modelId: process.env.BRAIN_AI_MODEL || 'qwen3:32b',
        contextWindow: 32768,
        maxOutputTokens: 2048,
        temperature: 0.2,
        toolCallingMode: 'auto',
        billingModel: 'local_free',
        allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 85,
        qualityTier: 'strong',
        speedTier: 'medium',
        pricing: { inputPer1M: 0, outputPer1M: 0 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: '',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'gemini',
        name: 'Google Gemini API',
        presetKey: 'gemini',
        type: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com',
        modelId: process.env.BRAIN_GEMINI_MODEL || 'gemini-4-hydrogen',
        contextWindow: 128000,
        maxOutputTokens: 4096,
        temperature: 0.2,
        toolCallingMode: 'native',
        billingModel: 'free_tier',
        allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 90,
        qualityTier: 'frontier',
        speedTier: 'fast',
        pricing: { inputPer1M: 0.10, outputPer1M: 0.40 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: 'GEMINI_API_KEY',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'groq-fast',
        name: 'Groq (Free / Fast Tier)',
        presetKey: 'groq',
        type: 'openai-compatible',
        baseUrl: 'https://api.groq.com/openai/v1',
        modelId: 'llama-3.3-70b-versatile',
        contextWindow: 131072,
        maxOutputTokens: 4096,
        temperature: 0.2,
        toolCallingMode: 'native',
        billingModel: 'free_tier',
        allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 82,
        qualityTier: 'strong',
        speedTier: 'fast',
        pricing: { inputPer1M: 0, outputPer1M: 0 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: 'GROQ_API_KEY',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'openrouter-free',
        name: 'OpenRouter (Multi-Model / Free)',
        presetKey: 'openrouter',
        type: 'openai-compatible',
        baseUrl: 'https://openrouter.ai/api/v1',
        modelId: 'qwen/qwen3-coder:free',
        contextWindow: 131072,
        maxOutputTokens: 4096,
        temperature: 0.2,
        toolCallingMode: 'auto',
        billingModel: 'free_tier',
        allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 75,
        qualityTier: 'strong',
        speedTier: 'medium',
        pricing: { inputPer1M: 0, outputPer1M: 0 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: 'OPENROUTER_API_KEY',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'codex-cli',
        name: 'OpenAI Codex CLI (ChatGPT Plus / SIWC)',
        presetKey: 'codex',
        type: 'codex',
        baseUrl: '',
        modelId: 'gpt-5-codex',
        contextWindow: 200000,
        maxOutputTokens: 8192,
        temperature: 0.2,
        toolCallingMode: 'native',
        billingModel: 'subscription',
        allowedWorkloads: ['interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 95,
        qualityTier: 'frontier',
        speedTier: 'medium',
        reasoningEffort: 'medium',
        runtimeCommand: '',
        runtimeArgs: ['app-server'],
        pricing: { inputPer1M: 0, outputPer1M: 0 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: '',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'antigravity-acp',
        name: 'Google Antigravity (agy ACP)',
        presetKey: 'antigravity',
        type: 'antigravity',
        baseUrl: '',
        modelId: 'gemini-4-hydrogen',
        contextWindow: 200000,
        maxOutputTokens: 8192,
        temperature: 0.2,
        toolCallingMode: 'native',
        billingModel: 'subscription',
        allowedWorkloads: ['interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 94,
        qualityTier: 'frontier',
        speedTier: 'fast',
        thinkingLevel: 'medium',
        runtimeCommand: '',
        runtimeArgs: ['acp'],
        pricing: { inputPer1M: 0, outputPer1M: 0 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: '',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'openai',
        name: 'OpenAI API (Metered Paid)',
        presetKey: 'openai',
        type: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        modelId: process.env.BRAIN_OPENAI_MODEL || 'gpt-4o-mini',
        contextWindow: 128000,
        maxOutputTokens: 4096,
        temperature: 0.2,
        toolCallingMode: 'native',
        billingModel: 'metered_paid',
        allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 40,
        qualityTier: 'frontier',
        speedTier: 'fast',
        pricing: { inputPer1M: 0.15, outputPer1M: 0.60 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: 'OPENAI_API_KEY',
        customHeadersEnc: null,
        customHeadersPublic: {}
      },
      {
        id: 'anthropic',
        name: 'Anthropic Claude API (Metered Paid)',
        presetKey: 'anthropic',
        type: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        modelId: process.env.BRAIN_ANTHROPIC_MODEL || 'claude-3-7-sonnet-latest',
        contextWindow: 200000,
        maxOutputTokens: 4096,
        temperature: 0.2,
        toolCallingMode: 'native',
        billingModel: 'metered_paid',
        allowedWorkloads: ['quant_research', 'interactive_coding', 'dev_assist'],
        paidFallbackApproved: false,
        priority: 35,
        qualityTier: 'frontier',
        speedTier: 'medium',
        pricing: { inputPer1M: 3.00, outputPer1M: 15.00 },
        dailyRequestBudget: 0,
        dailyCostBudgetUsd: 0,
        enabled: true,
        apiKeyEnc: null,
        apiKeyEnvVar: 'ANTHROPIC_API_KEY',
        customHeadersEnc: null,
        customHeadersPublic: {}
      }
    ]
  };
}

class ProviderVault {
  constructor() {
    ensureResearchDir();
    this.state = this._load();
  }

  _load() {
    const defaults = defaultProvidersState();
    if (!fs.existsSync(PROVIDERS_FILE)) {
      this._persist(defaults);
      return defaults;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(PROVIDERS_FILE, 'utf8'));
      if (!Array.isArray(parsed.providers) || !parsed.providers.length) {
        return defaults;
      }
      const existingIds = new Set(parsed.providers.map(x => x.id));
      const merged = parsed.providers.map(p => {
        const isLegacyColab = p.id === 'qwen-colab' && p.baseUrl === 'http://127.0.0.1:8000/v1' && !p.apiKeyEnc;
        return {
          ...p,
          billingModel: inferBillingModel(p),
          allowedWorkloads: inferAllowedWorkloads(p),
          paidFallbackApproved: Boolean(p.paidFallbackApproved),
          priority: Number(p.priority ?? 50),
          qualityTier: p.qualityTier || 'standard',
          speedTier: p.speedTier || 'medium',
          pricing: p.pricing || { inputPer1M: 0, outputPer1M: 0 },
          dailyRequestBudget: Number(p.dailyRequestBudget || 0),
          dailyCostBudgetUsd: Number(p.dailyCostBudgetUsd || 0),
          enabled: isLegacyColab ? false : (p.enabled !== false)
        };
      });
      // Ensure official runtime defaults exist for upgrade continuity without wiping user custom configs
      for (const def of defaults.providers) {
        if ((def.type === 'codex' || def.type === 'antigravity' || def.id === 'local-ollama') && !existingIds.has(def.id)) {
          merged.push(def);
        }
      }
      const nextActive = (!parsed.activeId || (parsed.activeId === 'qwen-colab' && merged.find(x => x.id === 'qwen-colab')?.enabled === false))
        ? (merged.find(x => x.id === 'local-ollama')?.id || merged[0].id)
        : parsed.activeId;
      return {
        activeId: nextActive,
        providers: merged
      };
    } catch {
      return defaults;
    }
  }

  _persist(data = this.state) {
    ensureResearchDir();
    fs.writeFileSync(PROVIDERS_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
  }

  _resolveApiKey(p) {
    const vaulted = decryptSecret(p.apiKeyEnc);
    if (vaulted) return { value: vaulted, source: 'vault' };
    const envVar = p.apiKeyEnvVar;
    if (envVar && process.env[envVar] && process.env[envVar].trim()) {
      return { value: process.env[envVar].trim(), source: `env:${envVar}` };
    }
    return { value: '', source: 'none' };
  }

  _resolveHeaders(p) {
    const publicH = p.customHeadersPublic && typeof p.customHeadersPublic === 'object' ? { ...p.customHeadersPublic } : {};
    const encStr = decryptSecret(p.customHeadersEnc);
    if (encStr) {
      try {
        const secretH = JSON.parse(encStr);
        Object.assign(publicH, secretH);
      } catch {}
    }
    return publicH;
  }

  _toPublic(p) {
    const keyInfo = this._resolveApiKey(p);
    const encStr = decryptSecret(p.customHeadersEnc);
    const secretHeaderNames = [];
    if (encStr) {
      try {
        secretHeaderNames.push(...Object.keys(JSON.parse(encStr)));
      } catch {}
    }
    return {
      id: p.id,
      name: p.name,
      presetKey: p.presetKey || p.type,
      type: p.type,
      isRuntime: RUNTIME_PROVIDER_TYPES.has(p.type),
      baseUrl: p.baseUrl || '',
      modelId: p.modelId || '',
      contextWindow: Number(p.contextWindow) || 32768,
      maxOutputTokens: Number(p.maxOutputTokens) || 2048,
      temperature: Number(p.temperature ?? 0.2),
      toolCallingMode: p.toolCallingMode || 'auto',
      billingModel: inferBillingModel(p),
      allowedWorkloads: inferAllowedWorkloads(p),
      paidFallbackApproved: Boolean(p.paidFallbackApproved),
      priority: Number(p.priority ?? 50),
      qualityTier: p.qualityTier || 'standard',
      speedTier: p.speedTier || 'medium',
      pricing: p.pricing || { inputPer1M: 0, outputPer1M: 0 },
      dailyRequestBudget: Number(p.dailyRequestBudget || 0),
      dailyCostBudgetUsd: Number(p.dailyCostBudgetUsd || 0),
      runtimeCommand: p.runtimeCommand || '',
      runtimeArgs: Array.isArray(p.runtimeArgs) ? p.runtimeArgs : [],
      reasoningEffort: p.reasoningEffort || 'medium',
      thinkingLevel: p.thinkingLevel || 'medium',
      enabled: p.enabled !== false,
      hasApiKey: Boolean(keyInfo.value),
      apiKeyMask: keyInfo.value ? maskSecret(keyInfo.value) : '',
      apiKeySource: keyInfo.source,
      apiKeyEnvVar: p.apiKeyEnvVar || '',
      customHeaders: p.customHeadersPublic || {},
      secretHeaderNames
    };
  }

  listPublic() {
    return {
      activeId: this.state.activeId,
      providers: this.state.providers.map(p => this._toPublic(p)),
      presets: PROVIDER_PRESETS
    };
  }

  getResolved(id) {
    const targetId = id || this.state.activeId;
    const p = this.state.providers.find(x => x.id === targetId) || this.state.providers[0];
    if (!p) return null;
    const keyInfo = this._resolveApiKey(p);
    return {
      id: p.id,
      name: p.name,
      presetKey: p.presetKey || p.type,
      type: p.type,
      isRuntime: RUNTIME_PROVIDER_TYPES.has(p.type),
      baseUrl: p.baseUrl || '',
      modelId: p.modelId || '',
      contextWindow: Number(p.contextWindow) || 32768,
      maxOutputTokens: Number(p.maxOutputTokens) || 2048,
      temperature: Number(p.temperature ?? 0.2),
      toolCallingMode: p.toolCallingMode || 'auto',
      billingModel: inferBillingModel(p),
      allowedWorkloads: inferAllowedWorkloads(p),
      paidFallbackApproved: Boolean(p.paidFallbackApproved),
      priority: Number(p.priority ?? 50),
      qualityTier: p.qualityTier || 'standard',
      speedTier: p.speedTier || 'medium',
      pricing: p.pricing || { inputPer1M: 0, outputPer1M: 0 },
      dailyRequestBudget: Number(p.dailyRequestBudget || 0),
      dailyCostBudgetUsd: Number(p.dailyCostBudgetUsd || 0),
      runtimeCommand: p.runtimeCommand || '',
      runtimeArgs: Array.isArray(p.runtimeArgs) ? p.runtimeArgs : [],
      reasoningEffort: p.reasoningEffort || 'medium',
      thinkingLevel: p.thinkingLevel || 'medium',
      enabled: p.enabled !== false,
      apiKey: keyInfo.value,
      apiKeySource: keyInfo.source,
      customHeaders: this._resolveHeaders(p)
    };
  }

  listAllResolved() {
    return this.state.providers.map(p => this.getResolved(p.id)).filter(Boolean);
  }

  setActive(id) {
    const found = this.state.providers.find(x => x.id === id);
    if (!found) throw Object.assign(new Error(`Provider "${id}" not found.`), { status: 404 });
    this.state.activeId = found.id;
    this._persist();
    return this.listPublic();
  }

  upsertProvider(input = {}) {
    const type = VALID_PROVIDER_TYPES.has(input.type)
      ? input.type
      : 'openai-compatible';
    const isRuntime = RUNTIME_PROVIDER_TYPES.has(type);

    const cleanId = String(input.id || `custom-${Date.now().toString(36)}`)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-')
      .slice(0, 48);

    const existingIdx = this.state.providers.findIndex(x => x.id === cleanId);
    const prev = existingIdx >= 0 ? this.state.providers[existingIdx] : null;

    const defaultBaseUrl = isRuntime
      ? ''
      : type === 'gemini'
        ? 'https://generativelanguage.googleapis.com'
        : type === 'anthropic'
          ? 'https://api.anthropic.com/v1'
          : 'https://api.openai.com/v1';

    const baseUrl = isRuntime
      ? ''
      : validateProviderBaseUrl(input.baseUrl ?? prev?.baseUrl ?? defaultBaseUrl, { allowEmpty: type === 'gemini' });

    const name = String(input.name || prev?.name || cleanId).trim().slice(0, 80);
    const modelId = String(input.modelId ?? prev?.modelId ?? '').trim().slice(0, 140);
    const contextWindow = Math.max(4096, Math.min(2000000, Number(input.contextWindow ?? prev?.contextWindow ?? 32768) || 32768));
    const maxOutputTokens = Math.max(128, Math.min(32768, Number(input.maxOutputTokens ?? prev?.maxOutputTokens ?? 2048) || 2048));
    const temperature = Math.max(0, Math.min(2, Number(input.temperature ?? prev?.temperature ?? 0.2)));
    const toolCallingMode = ['auto', 'native', 'json-fallback'].includes(input.toolCallingMode)
      ? input.toolCallingMode
      : (prev?.toolCallingMode || 'auto');

    const billingModel = VALID_BILLING_MODELS.has(input.billingModel)
      ? input.billingModel
      : inferBillingModel({ type, baseUrl, billingModel: prev?.billingModel });

    const allowedWorkloads = Array.isArray(input.allowedWorkloads) && input.allowedWorkloads.length
      ? input.allowedWorkloads.filter(w => ['quant_research', 'interactive_coding', 'dev_assist'].includes(w))
      : inferAllowedWorkloads({ type, allowedWorkloads: prev?.allowedWorkloads });

    const pricingIn = Math.max(0, Number(input.pricing?.inputPer1M ?? prev?.pricing?.inputPer1M ?? 0) || 0);
    const pricingOut = Math.max(0, Number(input.pricing?.outputPer1M ?? prev?.pricing?.outputPer1M ?? 0) || 0);

    // Secret API key handling: preserve existing encrypted key unless explicitly replaced or cleared
    let apiKeyEnc = prev?.apiKeyEnc || null;
    if (input.clearApiKey === true) {
      apiKeyEnc = null;
    } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
      apiKeyEnc = encryptSecret(input.apiKey.trim());
    }

    // Separate sensitive custom headers into encrypted blob so they are never returned to browser
    let customHeadersPublic = prev?.customHeadersPublic || {};
    let customHeadersEnc = prev?.customHeadersEnc || null;
    if (input.customHeaders && typeof input.customHeaders === 'object') {
      const sanitized = sanitizeCustomHeadersInput(input.customHeaders);
      const pub = {};
      const sec = {};
      if (!input.clearSecretHeaders && prev?.customHeadersEnc) {
        try { Object.assign(sec, JSON.parse(decryptSecret(prev.customHeadersEnc) || '{}')); } catch {}
      }
      for (const [hk, hv] of Object.entries(sanitized)) {
        if (SENSITIVE_HEADER_RE.test(hk)) sec[hk] = hv;
        else pub[hk] = hv;
      }
      customHeadersPublic = pub;
      customHeadersEnc = Object.keys(sec).length ? encryptSecret(JSON.stringify(sec)) : null;
    }

    let runtimeArgs = prev?.runtimeArgs || [];
    if (Array.isArray(input.runtimeArgs)) {
      runtimeArgs = input.runtimeArgs.map(a => String(a).trim()).filter(Boolean).slice(0, 16);
    } else if (typeof input.runtimeArgs === 'string') {
      runtimeArgs = input.runtimeArgs.split(/\s+/).map(s => s.trim()).filter(Boolean).slice(0, 16);
    }

    const record = {
      id: cleanId,
      name,
      presetKey: String(input.presetKey || prev?.presetKey || type).slice(0, 32),
      type,
      baseUrl,
      modelId,
      contextWindow,
      maxOutputTokens,
      temperature,
      toolCallingMode,
      billingModel,
      allowedWorkloads: allowedWorkloads.length ? allowedWorkloads : ['interactive_coding'],
      paidFallbackApproved: input.paidFallbackApproved !== undefined ? Boolean(input.paidFallbackApproved) : Boolean(prev?.paidFallbackApproved),
      priority: Math.max(1, Math.min(100, Number(input.priority ?? prev?.priority ?? 50) || 50)),
      qualityTier: ['standard', 'strong', 'frontier'].includes(input.qualityTier) ? input.qualityTier : (prev?.qualityTier || 'standard'),
      speedTier: ['fast', 'medium', 'slow'].includes(input.speedTier) ? input.speedTier : (prev?.speedTier || 'medium'),
      pricing: { inputPer1M: pricingIn, outputPer1M: pricingOut },
      dailyRequestBudget: Math.max(0, Number(input.dailyRequestBudget ?? prev?.dailyRequestBudget ?? 0) || 0),
      dailyCostBudgetUsd: Math.max(0, Number(input.dailyCostBudgetUsd ?? prev?.dailyCostBudgetUsd ?? 0) || 0),
      runtimeCommand: String(input.runtimeCommand ?? prev?.runtimeCommand ?? '').trim().slice(0, 260),
      runtimeArgs,
      reasoningEffort: ['low', 'medium', 'high', 'xhigh'].includes(input.reasoningEffort) ? input.reasoningEffort : (prev?.reasoningEffort || 'medium'),
      thinkingLevel: ['low', 'medium', 'high'].includes(input.thinkingLevel) ? input.thinkingLevel : (prev?.thinkingLevel || 'medium'),
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : (prev?.enabled !== false),
      apiKeyEnc,
      apiKeyEnvVar: input.apiKeyEnvVar ?? prev?.apiKeyEnvVar ?? (type === 'gemini' ? 'GEMINI_API_KEY' : type === 'openai' ? 'OPENAI_API_KEY' : (type === 'anthropic' || type === 'claude_acp') ? 'ANTHROPIC_API_KEY' : 'BRAIN_AI_API_KEY'),
      customHeadersEnc,
      customHeadersPublic
    };

    if (existingIdx >= 0) this.state.providers[existingIdx] = record;
    else this.state.providers.push(record);

    if (input.setActive) this.state.activeId = cleanId;
    this._persist();
    return { provider: this._toPublic(record), state: this.listPublic() };
  }

  deleteProvider(id) {
    if (this.state.providers.length <= 1) {
      throw Object.assign(new Error('Cannot delete the last remaining provider profile.'), { status: 400 });
    }
    const idx = this.state.providers.findIndex(x => x.id === id);
    if (idx < 0) throw Object.assign(new Error(`Provider "${id}" not found.`), { status: 404 });
    this.state.providers.splice(idx, 1);
    if (this.state.activeId === id) this.state.activeId = this.state.providers[0].id;
    this._persist();
    return this.listPublic();
  }

  /**
   * Resolves a transient test/discovery config (merging unsaved UI fields with saved encrypted secrets).
   */
  resolveForTest(input = {}) {
    const base = input.id ? this.getResolved(input.id) : this.getResolved();
    const type = VALID_PROVIDER_TYPES.has(input.type)
      ? input.type
      : (base?.type || 'openai-compatible');
    const isRuntime = RUNTIME_PROVIDER_TYPES.has(type);
    const baseUrl = isRuntime
      ? ''
      : validateProviderBaseUrl(input.baseUrl ?? base?.baseUrl ?? '', { allowEmpty: type === 'gemini' });
    const apiKey = (typeof input.apiKey === 'string' && input.apiKey.trim())
      ? input.apiKey.trim()
      : (input.clearApiKey ? '' : (base?.apiKey || ''));
    const customHeaders = {
      ...(base?.customHeaders || {}),
      ...sanitizeCustomHeadersInput(input.customHeaders)
    };
    return {
      id: input.id || base?.id || 'test',
      name: input.name || base?.name || 'Test Provider',
      type,
      isRuntime,
      baseUrl,
      modelId: String(input.modelId ?? base?.modelId ?? '').trim(),
      contextWindow: Number(input.contextWindow ?? base?.contextWindow ?? 32768) || 32768,
      maxOutputTokens: Number(input.maxOutputTokens ?? base?.maxOutputTokens ?? 2048) || 2048,
      temperature: Number(input.temperature ?? base?.temperature ?? 0.2),
      toolCallingMode: input.toolCallingMode || base?.toolCallingMode || 'auto',
      runtimeCommand: String(input.runtimeCommand ?? base?.runtimeCommand ?? '').trim(),
      runtimeArgs: Array.isArray(input.runtimeArgs) ? input.runtimeArgs : (base?.runtimeArgs || []),
      reasoningEffort: input.reasoningEffort || base?.reasoningEffort || 'medium',
      thinkingLevel: input.thinkingLevel || base?.thinkingLevel || 'medium',
      apiKey,
      customHeaders
    };
  }
}

module.exports = {
  RESEARCH_DIR,
  PROVIDER_PRESETS,
  RUNTIME_PROVIDER_TYPES,
  ProviderVault,
  validateProviderBaseUrl,
  maskSecret
};
