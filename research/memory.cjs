'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { RESEARCH_DIR } = require('./vault.cjs');

const CONV_FILE = path.join(RESEARCH_DIR, 'conversations.json');
const EXP_FILE = path.join(RESEARCH_DIR, 'experiments.json');
const HYP_FILE = path.join(RESEARCH_DIR, 'hypotheses.json');
const REP_FILE = path.join(RESEARCH_DIR, 'reports.json');
const CHECKPOINT_FILE = path.join(RESEARCH_DIR, 'checkpoints.json');

const MAX_CONVERSATIONS = 60;
const MAX_EXPERIMENTS = 250;
const MAX_HYPOTHESES = 120;
const MAX_REPORTS = 100;
const MAX_CHECKPOINTS = 40;

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(RESEARCH_DIR, { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9%+★_-]+/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2);
}

class ResearchMemoryStore {
  constructor() {
    fs.mkdirSync(RESEARCH_DIR, { recursive: true });
    this.conversations = readJsonSafe(CONV_FILE, []);
    this.experiments = readJsonSafe(EXP_FILE, []);
    this.hypotheses = readJsonSafe(HYP_FILE, []);
    this.reports = readJsonSafe(REP_FILE, []);
    this.checkpoints = readJsonSafe(CHECKPOINT_FILE, []);
  }

  // ==================== CONVERSATIONS ====================
  listConversations(limit = 40) {
    return [...this.conversations]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, limit)
      .map(c => ({
        id: c.id,
        title: c.title,
        mode: c.mode || 'orderflow',
        messageCount: c.messages?.length || 0,
        artifactCount: c.artifacts?.length || 0,
        highlightCount: c.chartHighlights?.length || 0,
        hasSummary: Boolean(c.summary),
        createdAt: c.createdAt,
        updatedAt: c.updatedAt
      }));
  }

  getConversation(id) {
    return this.conversations.find(c => c.id === id) || null;
  }

  createConversation({ title = 'New Research Session', mode = 'orderflow' } = {}) {
    const now = Date.now();
    const conv = {
      id: `conv_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      title: String(title || 'New Research Session').trim().slice(0, 100),
      mode,
      summary: '',
      messages: [],
      artifacts: [],
      chartHighlights: [],
      createdAt: now,
      updatedAt: now
    };
    this.conversations.unshift(conv);
    if (this.conversations.length > MAX_CONVERSATIONS) {
      this.conversations = this.conversations.slice(0, MAX_CONVERSATIONS);
    }
    writeJsonSafe(CONV_FILE, this.conversations);
    return conv;
  }

  saveConversation(conv) {
    if (!conv?.id) return null;
    conv.updatedAt = Date.now();
    const idx = this.conversations.findIndex(c => c.id === conv.id);
    if (idx >= 0) this.conversations[idx] = conv;
    else this.conversations.unshift(conv);
    if (this.conversations.length > MAX_CONVERSATIONS) {
      this.conversations = this.conversations.slice(0, MAX_CONVERSATIONS);
    }
    writeJsonSafe(CONV_FILE, this.conversations);
    return conv;
  }

  deleteConversation(id) {
    const before = this.conversations.length;
    this.conversations = this.conversations.filter(c => c.id !== id);
    if (this.conversations.length !== before) {
      writeJsonSafe(CONV_FILE, this.conversations);
      return true;
    }
    return false;
  }

  // ==================== EXPERIMENT MEMORY ====================
  recordExperiment(exp) {
    const now = Date.now();
    const rec = {
      id: `exp_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      createdAt: now,
      conversationId: exp.conversationId || null,
      tool: exp.tool || 'brain_run_backtest',
      mode: exp.mode || 'backtest',
      name: String(exp.name || 'Unnamed Experiment').slice(0, 140),
      spec: exp.spec || {},
      metrics: exp.metrics || {},
      split: exp.split || null,
      overfittingRisk: exp.overfittingRisk || 'unknown',
      flags: Array.isArray(exp.flags) ? exp.flags.slice(0, 6) : [],
      tags: Array.isArray(exp.tags) ? exp.tags.slice(0, 14) : []
    };
    this.experiments.unshift(rec);
    if (this.experiments.length > MAX_EXPERIMENTS) {
      this.experiments = this.experiments.slice(0, MAX_EXPERIMENTS);
    }
    writeJsonSafe(EXP_FILE, this.experiments);
    return rec;
  }

  listExperiments({ search = '', limit = 40 } = {}) {
    let list = [...this.experiments];
    const q = String(search || '').trim().toLowerCase();
    if (q) {
      list = list.filter(e =>
        String(e.name || '').toLowerCase().includes(q) ||
        String(e.tool || '').toLowerCase().includes(q) ||
        (e.tags || []).some(t => String(t).toLowerCase().includes(q))
      );
    }
    return list.slice(0, Math.max(1, Math.min(100, limit)));
  }

  deleteExperiment(id) {
    const before = this.experiments.length;
    this.experiments = this.experiments.filter(e => e.id !== id);
    if (this.experiments.length !== before) {
      writeJsonSafe(EXP_FILE, this.experiments);
      return true;
    }
    return false;
  }

  retrieveRelevantExperiments(query, limit = 5) {
    if (!this.experiments.length) return [];
    const qTokens = new Set(tokenize(query));
    const scored = this.experiments.map((e, idx) => {
      const hay = tokenize([e.name, e.mode, ...(e.tags || []), JSON.stringify(e.spec || {})].join(' '));
      let overlap = 0;
      for (const tok of hay) {
        if (qTokens.has(tok)) overlap++;
      }
      const recencyBonus = Math.max(0, 1 - idx / 40) * 0.5;
      return { e, score: overlap + recencyBonus };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(x => ({
      id: x.e.id,
      name: x.e.name,
      tool: x.e.tool,
      stop: x.e.spec?.stop ?? x.e.spec?.customStop ?? null,
      target: x.e.spec?.target ?? x.e.spec?.customTarget ?? null,
      trades: x.e.metrics?.trades ?? null,
      winRatePct: x.e.metrics?.winRatePct ?? x.e.metrics?.wr ?? null,
      pf: x.e.metrics?.profitFactor ?? x.e.metrics?.pf ?? null,
      netPts: x.e.metrics?.netPts ?? null,
      maxDdPts: x.e.metrics?.maxDdPts ?? x.e.metrics?.maxDd ?? null,
      isNetPts: x.e.split?.inSample?.netPts ?? null,
      oosNetPts: x.e.split?.outOfSample?.netPts ?? null,
      overfittingRisk: x.e.overfittingRisk
    }));
  }

  // ==================== HYPOTHESIS TRACKER ====================
  listHypotheses(limit = 50) {
    return [...this.hypotheses]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, limit);
  }

  upsertHypothesis(input = {}) {
    const now = Date.now();
    const status = ['proposed', 'testing', 'supported', 'rejected', 'inconclusive'].includes(input.status)
      ? input.status
      : 'proposed';

    if (input.id) {
      const idx = this.hypotheses.findIndex(h => h.id === input.id);
      if (idx >= 0) {
        const cur = this.hypotheses[idx];
        const updated = {
          ...cur,
          title: input.title != null ? String(input.title).trim().slice(0, 140) : cur.title,
          statement: input.statement != null ? String(input.statement).trim().slice(0, 600) : cur.statement,
          status,
          evidence: input.evidence != null ? String(input.evidence).trim().slice(0, 800) : cur.evidence,
          experimentIds: Array.isArray(input.experimentIds) ? input.experimentIds.slice(0, 20) : cur.experimentIds,
          updatedAt: now
        };
        this.hypotheses[idx] = updated;
        writeJsonSafe(HYP_FILE, this.hypotheses);
        return updated;
      }
    }

    const rec = {
      id: `hyp_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      title: String(input.title || 'Untitled Hypothesis').trim().slice(0, 140),
      statement: String(input.statement || '').trim().slice(0, 600),
      status,
      evidence: String(input.evidence || '').trim().slice(0, 800),
      experimentIds: Array.isArray(input.experimentIds) ? input.experimentIds.slice(0, 20) : [],
      conversationId: input.conversationId || null,
      createdAt: now,
      updatedAt: now
    };
    this.hypotheses.unshift(rec);
    if (this.hypotheses.length > MAX_HYPOTHESES) {
      this.hypotheses = this.hypotheses.slice(0, MAX_HYPOTHESES);
    }
    writeJsonSafe(HYP_FILE, this.hypotheses);
    return rec;
  }

  deleteHypothesis(id) {
    const before = this.hypotheses.length;
    this.hypotheses = this.hypotheses.filter(h => h.id !== id);
    if (this.hypotheses.length !== before) {
      writeJsonSafe(HYP_FILE, this.hypotheses);
      return true;
    }
    return false;
  }

  // ==================== PERSISTENT REPORTS ====================
  listReports(limit = 50) {
    return [...this.reports]
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
      .slice(0, limit);
  }

  saveReport(input = {}) {
    const now = Date.now();
    const rec = {
      id: `rep_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      title: String(input.title || 'Quantitative Research Report').trim().slice(0, 140),
      mode: input.mode || 'report',
      conversationId: input.conversationId || null,
      markdown: String(input.markdown || '').slice(0, 80000),
      artifacts: Array.isArray(input.artifacts) ? input.artifacts.slice(0, 12) : [],
      chartHighlights: Array.isArray(input.chartHighlights) ? input.chartHighlights.slice(0, 24) : [],
      createdAt: now
    };
    this.reports.unshift(rec);
    if (this.reports.length > MAX_REPORTS) {
      this.reports = this.reports.slice(0, MAX_REPORTS);
    }
    writeJsonSafe(REP_FILE, this.reports);
    return rec;
  }

  deleteReport(id) {
    const before = this.reports.length;
    this.reports = this.reports.filter(r => r.id !== id);
    if (this.reports.length !== before) {
      writeJsonSafe(REP_FILE, this.reports);
      return true;
    }
    return false;
  }

  // ==================== RESUMABLE RUN CHECKPOINTS ====================
  listCheckpoints(limit = 30) {
    return [...this.checkpoints]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, limit)
      .map(c => ({
        runId: c.runId,
        conversationId: c.conversationId,
        mode: c.mode,
        workload: c.workload || 'quant_research',
        prompt: String(c.prompt || '').slice(0, 140),
        step: Number(c.step || 0),
        maxSteps: Number(c.maxSteps || 8),
        status: c.status || 'paused',
        lastProviderId: c.lastProviderId || null,
        error: c.error || null,
        toolCount: Array.isArray(c.toolTimeline) ? c.toolTimeline.length : 0,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt
      }));
  }

  getCheckpoint(runId) {
    return this.checkpoints.find(c => c.runId === runId) || null;
  }

  saveCheckpoint(cp) {
    if (!cp?.runId) return null;
    const now = Date.now();
    const rec = {
      ...cp,
      createdAt: cp.createdAt || now,
      updatedAt: now
    };
    const idx = this.checkpoints.findIndex(c => c.runId === cp.runId);
    if (idx >= 0) this.checkpoints[idx] = rec;
    else this.checkpoints.unshift(rec);
    if (this.checkpoints.length > MAX_CHECKPOINTS) {
      this.checkpoints = this.checkpoints.slice(0, MAX_CHECKPOINTS);
    }
    writeJsonSafe(CHECKPOINT_FILE, this.checkpoints);
    return rec;
  }

  deleteCheckpoint(runId) {
    const before = this.checkpoints.length;
    this.checkpoints = this.checkpoints.filter(c => c.runId !== runId);
    if (this.checkpoints.length !== before) {
      writeJsonSafe(CHECKPOINT_FILE, this.checkpoints);
      return true;
    }
    return false;
  }
}

module.exports = {
  ResearchMemoryStore
};
