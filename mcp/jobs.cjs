'use strict';

const crypto = require('node:crypto');

class ResearchJobManager {
  constructor(config) {
    this.config = config;
    this.jobs = new Map(); // jobId -> record
    this.queue = [];
    this.activeCount = 0;
  }

  _pruneExpired() {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      if (job.status === 'running' || job.status === 'queued') continue;
      if (job.finishedAt && (now - job.finishedAt) > this.config.jobTtlMs) {
        this.jobs.delete(id);
      }
    }
    while (this.jobs.size > this.config.maxStoredJobs) {
      let oldestFinished = null;
      for (const [id, job] of this.jobs.entries()) {
        if (job.status === 'running' || job.status === 'queued') continue;
        if (!oldestFinished || job.createdAt < oldestFinished.createdAt) {
          oldestFinished = { id, createdAt: job.createdAt };
        }
      }
      if (!oldestFinished) break;
      this.jobs.delete(oldestFinished.id);
    }
  }

  enqueue(type, meta, runner) {
    this._pruneExpired();
    if (this.queue.length >= this.config.maxStoredJobs) {
      throw new Error(`Async job queue full (${this.queue.length} pending). Cancel or wait for existing jobs.`);
    }

    const id = `job_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const controller = new AbortController();
    const record = {
      id,
      type,
      status: 'queued',
      meta: meta || {},
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      elapsedMs: null,
      result: null,
      error: null,
      controller,
      runner
    };

    this.jobs.set(id, record);
    this.queue.push(record);
    this._drain();

    return this._publicSummary(record, false);
  }

  _drain() {
    while (this.activeCount < this.config.maxConcurrentJobs && this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job || job.status === 'cancelled') continue;
      this._runJob(job);
    }
  }

  async _runJob(job) {
    this.activeCount++;
    job.status = 'running';
    job.startedAt = Date.now();
    try {
      const result = await job.runner(job.controller.signal);
      if (job.status === 'cancelled' || job.controller.signal.aborted) {
        job.status = 'cancelled';
        job.error = job.error || 'Cancelled by caller';
      } else {
        job.status = 'completed';
        job.result = result;
      }
    } catch (err) {
      if (job.status === 'cancelled' || job.controller.signal.aborted || err?.code === 'CANCELLED') {
        job.status = 'cancelled';
        job.error = err?.message || 'Cancelled';
      } else {
        job.status = 'failed';
        job.error = err?.message || String(err);
      }
    } finally {
      job.finishedAt = Date.now();
      job.elapsedMs = job.startedAt ? (job.finishedAt - job.startedAt) : 0;
      job.runner = null;
      this.activeCount--;
      this._drain();
    }
  }

  getJob(jobId, includeResult = true) {
    this._pruneExpired();
    const job = this.jobs.get(jobId);
    if (!job) return null;
    return this._publicSummary(job, includeResult);
  }

  getCompletedResult(jobId) {
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'completed') return null;
    return job.result;
  }

  listJobs(limit = 20) {
    this._pruneExpired();
    const all = [...this.jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, Math.max(1, Math.min(50, limit)));
    return all.map(j => this._publicSummary(j, false));
  }

  cancel(jobId) {
    const job = this.jobs.get(jobId);
    if (!job) return { ok: false, found: false, message: `Job "${jobId}" not found.` };
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return { ok: false, found: true, status: job.status, message: `Job "${jobId}" is already ${job.status}.` };
    }
    job.status = 'cancelled';
    job.error = 'Cancelled by user';
    job.finishedAt = Date.now();
    job.elapsedMs = job.startedAt ? (job.finishedAt - job.startedAt) : 0;
    try {
      job.controller.abort(new Error('Job cancelled'));
    } catch {}
    const qIdx = this.queue.indexOf(job);
    if (qIdx >= 0) this.queue.splice(qIdx, 1);
    return { ok: true, found: true, jobId, status: 'cancelled' };
  }

  stats() {
    let queued = 0, running = 0, completed = 0, failed = 0, cancelled = 0;
    for (const j of this.jobs.values()) {
      if (j.status === 'queued') queued++;
      else if (j.status === 'running') running++;
      else if (j.status === 'completed') completed++;
      else if (j.status === 'failed') failed++;
      else if (j.status === 'cancelled') cancelled++;
    }
    return {
      maxConcurrent: this.config.maxConcurrentJobs,
      queued,
      running,
      completed,
      failed,
      cancelled,
      totalTracked: this.jobs.size
    };
  }

  cancelAll() {
    for (const [id, job] of this.jobs.entries()) {
      if (job.status === 'queued' || job.status === 'running') {
        this.cancel(id);
      }
    }
  }

  _publicSummary(job, includeResult) {
    const out = {
      jobId: job.id,
      type: job.type,
      status: job.status,
      meta: job.meta,
      createdAt: new Date(job.createdAt).toISOString(),
      startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
      finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
      elapsedMs: job.elapsedMs ?? (job.startedAt ? Date.now() - job.startedAt : 0)
    };
    if (job.error) out.error = job.error;
    if (includeResult && job.status === 'completed') {
      out.result = job.result;
    }
    return out;
  }
}

module.exports = {
  ResearchJobManager
};
