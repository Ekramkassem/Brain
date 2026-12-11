'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  defaultRegistry,
  parseFrontmatter,
  serializeFrontmatter,
  sanitizeUntrustedMarkdown,
  scanSuspiciousContent,
  normalizeSkillSlug,
  isValidSkillId,
  ensureInsideDir,
  sha256,
  estimateTokens
} = require('./skills-loader.cjs');

const ALLOWED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'raw.githubusercontent.com',
  'codeload.github.com',
  'objects.githubusercontent.com'
]);

const MAX_REMOTE_FILE_BYTES = 256 * 1024;
const MAX_LOCAL_FILES_PER_SKILL = 16;
const MAX_DISCOVERY_CANDIDATES = 24;

function isPrivateOrMetadataHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (h === '169.254.169.254' || h === 'metadata.google.internal' || h === 'metadata' || h === '100.100.100.200') return true;
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^127\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (/^(fc|fd|fe80):/i.test(h)) return true;
  return false;
}

function assertSafeRemoteUrl(rawUrl, { allowedTestHosts = null } = {}) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    throw Object.assign(new Error(`Invalid remote URL: ${rawUrl}`), { status: 400 });
  }
  const host = u.hostname.toLowerCase();
  const isTestAllowed = allowedTestHosts instanceof Set && allowedTestHosts.has(u.host.toLowerCase());
  if (!isTestAllowed) {
    if (u.protocol !== 'https:') {
      throw Object.assign(new Error('Only HTTPS GitHub URLs are allowed.'), { status: 400 });
    }
    if (u.username || u.password) {
      throw Object.assign(new Error('Credentials in remote URLs are forbidden.'), { status: 400 });
    }
    if (isPrivateOrMetadataHost(host)) {
      throw Object.assign(new Error(`Blocked private or metadata host: ${host}`), { status: 400 });
    }
    if (!ALLOWED_GITHUB_HOSTS.has(host)) {
      throw Object.assign(new Error(`Host "${host}" is not in the GitHub allowlist.`), { status: 400 });
    }
  }
  return u;
}

function parseGitHubUrl(input, overrideRef = null) {
  const trimmed = String(input || '').trim();
  if (!trimmed) {
    throw Object.assign(new Error('GitHub repository URL is required.'), { status: 400 });
  }

  let normalized = trimmed;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed)) {
    normalized = `https://github.com/${trimmed}`;
  }

  const u = assertSafeRemoteUrl(normalized);
  if (u.hostname.toLowerCase() !== 'github.com') {
    throw Object.assign(new Error('Please enter a https://github.com/owner/repo URL.'), { status: 400 });
  }

  const segs = u.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (segs.length < 2) {
    throw Object.assign(new Error('GitHub URL must include owner and repository (https://github.com/owner/repo).'), { status: 400 });
  }

  const owner = segs[0];
  const repo = segs[1].replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
    throw Object.assign(new Error('Invalid GitHub owner or repository name.'), { status: 400 });
  }

  let ref = overrideRef ? String(overrideRef).trim() : null;
  let subPath = '';
  if (segs.length >= 4 && (segs[2] === 'tree' || segs[2] === 'blob')) {
    if (!ref) ref = decodeURIComponent(segs[3]);
    subPath = segs.slice(4).map(s => decodeURIComponent(s)).join('/');
    if (segs[2] === 'blob' && subPath.endsWith('/SKILL.md')) {
      subPath = subPath.slice(0, -'/SKILL.md'.length);
    } else if (segs[2] === 'blob' && subPath === 'SKILL.md') {
      subPath = '';
    }
  }

  return {
    owner,
    repo,
    ref,
    subPath: subPath.replace(/^\/+|\/+$/g, ''),
    repoUrl: `https://github.com/${owner}/${repo}`
  };
}

class SkillsImporter {
  constructor({
    registry = defaultRegistry,
    fetchImpl = null,
    apiBase = 'https://api.github.com',
    rawBase = 'https://raw.githubusercontent.com',
    allowedTestHosts = null
  } = {}) {
    this.registry = registry;
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.apiBase = apiBase.replace(/\/+$/, '');
    this.rawBase = rawBase.replace(/\/+$/, '');
    this.allowedTestHosts = allowedTestHosts instanceof Set ? allowedTestHosts : null;
  }

  async _safeFetch(url, { accept = 'application/vnd.github+json', timeoutMs = 15000 } = {}) {
    let currentUrl = String(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('GitHub request timed out')), timeoutMs);

    try {
      for (let hop = 0; hop < 4; hop++) {
        assertSafeRemoteUrl(currentUrl, { allowedTestHosts: this.allowedTestHosts });
        const headers = {
          'Accept': accept,
          'User-Agent': 'OrderFlow-Brain-Studio-SkillsImporter/1.0'
        };
        if (process.env.GITHUB_TOKEN && currentUrl.startsWith(this.apiBase)) {
          headers['Authorization'] = `Bearer ${process.env.GITHUB_TOKEN}`;
        }
        const res = await this.fetchImpl(currentUrl, {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: controller.signal
        });

        if (res.status >= 300 && res.status < 400) {
          const loc = res.headers?.get ? res.headers.get('location') : res.headers?.location;
          if (!loc) throw Object.assign(new Error(`Redirect without location header from ${currentUrl}`), { status: 502 });
          const nextUrl = new URL(loc, currentUrl).toString();
          assertSafeRemoteUrl(nextUrl, { allowedTestHosts: this.allowedTestHosts });
          currentUrl = nextUrl;
          continue;
        }

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw Object.assign(
            new Error(`GitHub HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText || 'request failed'}`),
            { status: res.status === 404 ? 404 : 502 }
          );
        }

        const text = await res.text();
        if (Buffer.byteLength(text, 'utf8') > MAX_REMOTE_FILE_BYTES * 4) {
          throw Object.assign(new Error('Remote response exceeded safety size limit.'), { status: 413 });
        }
        return text;
      }
      throw Object.assign(new Error('Too many HTTP redirects from GitHub.'), { status: 502 });
    } finally {
      clearTimeout(timer);
    }
  }

  async _fetchJson(url) {
    const text = await this._safeFetch(url, { accept: 'application/vnd.github+json' });
    return JSON.parse(text);
  }

  async _fetchRawText(owner, repo, commitSha, repoFilePath) {
    const cleanPath = String(repoFilePath || '').replace(/^\/+/, '');
    if (cleanPath.includes('..')) {
      throw Object.assign(new Error(`Unsafe remote path rejected: ${cleanPath}`), { status: 400 });
    }
    const url = `${this.rawBase}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(commitSha)}/${cleanPath}`;
    const text = await this._safeFetch(url, { accept: 'text/plain; charset=utf-8' });
    if (Buffer.byteLength(text, 'utf8') > MAX_REMOTE_FILE_BYTES) {
      throw Object.assign(new Error(`Skill file "${cleanPath}" exceeds ${MAX_REMOTE_FILE_BYTES / 1024}KB safety limit.`), { status: 413 });
    }
    return text;
  }

  _inspectDependenciesAndDuplicates(id, frontmatter, contentHash, provenanceUrl) {
    const installed = this.registry.listSkills({ includeContent: false });
    const byId = new Map(installed.map(s => [s.id, s]));

    const rawDeps = Array.isArray(frontmatter.dependencies) ? frontmatter.dependencies : [];
    const missingDependencies = [];
    const satisfiedDependencies = [];
    for (const d of rawDeps) {
      const depId = normalizeSkillSlug(typeof d === 'string' ? d : (d?.id || d?.name || ''));
      if (!depId) continue;
      const found = byId.get(depId);
      if (!found) {
        missingDependencies.push({ id: depId, status: 'missing' });
      } else if (!found.approved || !found.enabled) {
        missingDependencies.push({ id: depId, status: !found.approved ? 'awaiting_approval' : 'disabled' });
      } else {
        satisfiedDependencies.push({ id: depId, version: found.version });
      }
    }

    const sameId = byId.get(id) || null;
    const sameHash = installed.find(s => s.contentSha256 === contentHash) || null;
    const sameSource = provenanceUrl
      ? installed.find(s => s.provenance?.url && s.provenance.url === provenanceUrl) || null
      : null;

    return {
      missingDependencies,
      satisfiedDependencies,
      duplicate: Boolean(sameHash || sameId),
      duplicateReason: sameHash
        ? `Identical content hash matches installed skill "${sameHash.id}"`
        : sameSource
          ? `Already imported from same path as "${sameSource.id}"`
          : sameId
            ? `Slug "${sameId.id}" already exists locally`
            : null
    };
  }

  /**
   * Browses a public GitHub repo (or subdirectory), resolves exact commit SHA,
   * inspects license, discovers all SKILL.md candidates + optional references/examples,
   * flags any executable scripts, and returns previews without modifying disk state.
   */
  async browseGitHubRepo({ url, ref = null } = {}) {
    const parsed = parseGitHubUrl(url, ref);
    const repoMeta = await this._fetchJson(`${this.apiBase}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`);
    const targetRef = parsed.ref || repoMeta.default_branch || 'main';

    const commitMeta = await this._fetchJson(
      `${this.apiBase}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/commits/${encodeURIComponent(targetRef)}`
    );
    const commitSha = commitMeta.sha;
    if (!commitSha) {
      throw Object.assign(new Error(`Unable to resolve commit SHA for ref "${targetRef}".`), { status: 502 });
    }

    const treeResp = await this._fetchJson(
      `${this.apiBase}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/git/trees/${encodeURIComponent(commitSha)}?recursive=1`
    );
    const blobs = (treeResp.tree || []).filter(item => item.type === 'blob' && item.path);

    const scopedBlobs = parsed.subPath
      ? blobs.filter(b => b.path === parsed.subPath || b.path.startsWith(parsed.subPath + '/'))
      : blobs;

    // Discover SKILL.md files first
    let skillEntries = scopedBlobs.filter(b => path.posix.basename(b.path) === 'SKILL.md');
    // Fallback: if browsing a specific subPath that only contains *.md skill files without SKILL.md
    if (!skillEntries.length && parsed.subPath) {
      skillEntries = scopedBlobs.filter(b =>
        b.path.endsWith('.md') && !/\/(references|examples)\//i.test(b.path) && path.posix.basename(b.path).toLowerCase() !== 'readme.md'
      );
    }

    const candidates = [];
    for (const entry of skillEntries.slice(0, MAX_DISCOVERY_CANDIDATES)) {
      const skillRoot = path.posix.dirname(entry.path);
      const isSkillDir = path.posix.basename(entry.path) === 'SKILL.md';
      const prefix = skillRoot === '.' ? '' : skillRoot + '/';

      const siblingFiles = isSkillDir
        ? blobs.filter(b => b.path.startsWith(prefix) && b.path !== entry.path).map(b => b.path.slice(prefix.length))
        : [];

      const refFiles = siblingFiles.filter(p => /^references\/[^/]+\.md$/i.test(p)).slice(0, MAX_LOCAL_FILES_PER_SKILL);
      const exFiles = siblingFiles.filter(p => /^examples\/[^/]+\.md$/i.test(p)).slice(0, MAX_LOCAL_FILES_PER_SKILL);
      const nonMdSiblings = siblingFiles.filter(p => !p.endsWith('.md'));

      let rawText = '';
      let previewError = null;
      try {
        rawText = await this._fetchRawText(parsed.owner, parsed.repo, commitSha, entry.path);
      } catch (err) {
        previewError = err.message;
      }

      const { frontmatter, body } = parseFrontmatter(rawText);
      const rawSlug = frontmatter.name || (skillRoot !== '.' ? path.posix.basename(skillRoot) : parsed.repo);
      const id = normalizeSkillSlug(rawSlug) || normalizeSkillSlug(`${parsed.repo}-skill`);
      const contentHash = sha256(rawText);
      const provenanceUrl = `${parsed.repoUrl}/blob/${commitSha}/${entry.path}`;
      const depAndDup = this._inspectDependenciesAndDuplicates(id, frontmatter, contentHash, provenanceUrl);
      const security = scanSuspiciousContent(rawText, nonMdSiblings);

      candidates.push({
        skillPath: entry.path,
        skillRoot: skillRoot === '.' ? '' : skillRoot,
        suggestedId: id,
        name: frontmatter.name || id,
        title: frontmatter.title || frontmatter.name || id,
        description: frontmatter.description || body.split(/\r?\n/).find(l => l.trim() && !l.startsWith('#'))?.slice(0, 200) || '',
        category: frontmatter.category || 'imported',
        version: String(frontmatter.version || '1.0.0'),
        workloads: Array.isArray(frontmatter.workloads) ? frontmatter.workloads : ['*'],
        modes: Array.isArray(frontmatter.modes) ? frontmatter.modes : ['*'],
        tags: Array.isArray(frontmatter.tags) ? frontmatter.tags : [],
        dependencies: Array.isArray(frontmatter.dependencies) ? frontmatter.dependencies : [],
        referenceCount: refFiles.length,
        exampleCount: exFiles.length,
        referencePaths: refFiles.map(p => prefix + p),
        examplePaths: exFiles.map(p => prefix + p),
        approxTokens: estimateTokens(body),
        preview: sanitizeUntrustedMarkdown(body).slice(0, 900),
        previewError,
        securityWarnings: security.warnings,
        flaggedFiles: security.flaggedFiles,
        ...depAndDup
      });
    }

    return {
      ok: true,
      repository: {
        owner: parsed.owner,
        repo: parsed.repo,
        url: parsed.repoUrl,
        ref: targetRef,
        defaultBranch: repoMeta.default_branch || targetRef,
        commitSha,
        subPath: parsed.subPath,
        description: repoMeta.description || '',
        stars: repoMeta.stargazers_count ?? null,
        license: repoMeta.license?.spdx_id || repoMeta.license?.name || 'Unspecified',
        truncatedTree: Boolean(treeResp.truncated)
      },
      candidates
    };
  }

  /**
   * Imports one or more selected skills from a GitHub repository.
   * Always pins commitSha + provenance and stages skills as
   * { approved: false, enabled: false } until explicit user approval.
   */
  async importFromGitHub({ url, ref = null, skillPaths = [] } = {}) {
    const browse = await this.browseGitHubRepo({ url, ref });
    const { repository, candidates } = browse;

    const wantedSet = Array.isArray(skillPaths) && skillPaths.length
      ? new Set(skillPaths.map(p => String(p).replace(/^\/+/, '')))
      : null;

    const selected = wantedSet
      ? candidates.filter(c => wantedSet.has(c.skillPath))
      : (candidates.length === 1 ? candidates : []);

    if (!selected.length) {
      throw Object.assign(
        new Error(candidates.length > 1
          ? 'Multiple skills found in repository; please specify skillPaths to import.'
          : 'No valid SKILL.md candidates found in the selected GitHub repository/path.'),
        { status: 400 }
      );
    }

    const imported = [];
    for (const cand of selected) {
      const rawText = await this._fetchRawText(repository.owner, repository.repo, repository.commitSha, cand.skillPath);
      const cleanRaw = sanitizeUntrustedMarkdown(rawText);
      const { frontmatter, body, hasFrontmatter } = parseFrontmatter(cleanRaw);

      // Avoid overwriting core protected skills by prefixing with repo name if slug collides
      let targetId = cand.suggestedId;
      const existing = this.registry.getSkill(targetId);
      if (existing && (existing.coreProtected || existing.provenance?.repo !== repository.repo)) {
        targetId = normalizeSkillSlug(`${repository.repo}-${targetId}`);
      }
      if (!isValidSkillId(targetId)) {
        targetId = normalizeSkillSlug(`gh-${repository.repo}-${Date.now().toString(36)}`);
      }

      const fm = {
        ...frontmatter,
        name: targetId,
        title: frontmatter.title || cand.title || targetId,
        description: frontmatter.description || cand.description || `Imported from ${repository.owner}/${repository.repo}`,
        category: frontmatter.category || 'imported',
        version: String(frontmatter.version || '1.0.0'),
        author: frontmatter.author || repository.owner,
        license: frontmatter.license || repository.license
      };
      const serialized = hasFrontmatter ? serializeFrontmatter(fm, sanitizeUntrustedMarkdown(body)) : serializeFrontmatter(fm, cleanRaw);

      const refs = [];
      for (const rp of cand.referencePaths || []) {
        const refRaw = await this._fetchRawText(repository.owner, repository.repo, repository.commitSha, rp).catch(() => null);
        if (refRaw) {
          refs.push({ name: path.posix.basename(rp), content: sanitizeUntrustedMarkdown(refRaw) });
        }
      }
      const exs = [];
      for (const ep of cand.examplePaths || []) {
        const exRaw = await this._fetchRawText(repository.owner, repository.repo, repository.commitSha, ep).catch(() => null);
        if (exRaw) {
          exs.push({ name: path.posix.basename(ep), content: sanitizeUntrustedMarkdown(exRaw) });
        }
      }

      const targetDir = ensureInsideDir(this.registry.skillsDir, path.join(this.registry.skillsDir, targetId));
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(ensureInsideDir(targetDir, path.join(targetDir, 'SKILL.md')), serialized, 'utf8');

      if (refs.length) {
        const refDir = ensureInsideDir(targetDir, path.join(targetDir, 'references'));
        fs.mkdirSync(refDir, { recursive: true });
        for (const r of refs) {
          fs.writeFileSync(ensureInsideDir(refDir, path.join(refDir, r.name)), r.content, 'utf8');
        }
      }
      if (exs.length) {
        const exDir = ensureInsideDir(targetDir, path.join(targetDir, 'examples'));
        fs.mkdirSync(exDir, { recursive: true });
        for (const ex of exs) {
          fs.writeFileSync(ensureInsideDir(exDir, path.join(exDir, ex.name)), ex.content, 'utf8');
        }
      }

      const provenance = {
        provider: 'github',
        owner: repository.owner,
        repo: repository.repo,
        url: repository.url,
        ref: repository.ref,
        commitSha: repository.commitSha,
        skillPath: cand.skillPath,
        license: repository.license,
        importedAt: Date.now(),
        contentSha256: sha256(serialized),
        upstreamRawSha256: sha256(rawText)
      };

      // CRITICAL SECURITY GATE: Always stage imported skills unapproved + disabled until explicit user approval.
      this.registry.registerSkillMetadata(targetId, {
        trustLevel: 'untrusted',
        sourceType: 'github',
        approved: false,
        enabled: false,
        updateAvailable: false,
        latestUpstreamSha: repository.commitSha,
        provenance
      });

      const stagedSkill = this.registry.getSkill(targetId);
      imported.push({
        skill: stagedSkill,
        missingDependencies: cand.missingDependencies,
        securityWarnings: cand.securityWarnings,
        flaggedFiles: cand.flaggedFiles,
        duplicate: cand.duplicate,
        duplicateReason: cand.duplicateReason
      });
    }

    return {
      ok: true,
      staged: true,
      requiresApproval: true,
      repository,
      imported
    };
  }

  async checkGitHubUpdate(skillId) {
    const skill = this.registry.getSkill(skillId);
    if (!skill) throw Object.assign(new Error(`Skill "${skillId}" not found.`), { status: 404 });
    if (skill.sourceType !== 'github' || !skill.provenance?.owner || !skill.provenance?.repo) {
      throw Object.assign(new Error(`Skill "${skillId}" is not a GitHub-imported skill.`), { status: 400 });
    }

    const { owner, repo, ref, commitSha, skillPath, upstreamRawSha256 } = skill.provenance;
    const commitMeta = await this._fetchJson(
      `${this.apiBase}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref || 'main')}`
    );
    const latestCommitSha = commitMeta.sha;
    let fileChanged = false;
    let latestFileSha = null;
    if (latestCommitSha && skillPath) {
      const latestText = await this._fetchRawText(owner, repo, latestCommitSha, skillPath).catch(() => null);
      if (latestText !== null) {
        latestFileSha = sha256(latestText);
        fileChanged = Boolean(upstreamRawSha256 ? latestFileSha !== upstreamRawSha256 : latestCommitSha !== commitSha);
      }
    }

    const updateAvailable = Boolean(latestCommitSha && latestCommitSha !== commitSha && (fileChanged || !latestFileSha));
    this.registry.registerSkillMetadata(skill.id, {
      updateAvailable,
      latestUpstreamSha: latestCommitSha || commitSha
    });

    return {
      ok: true,
      skillId: skill.id,
      currentCommitSha: commitSha,
      latestCommitSha,
      updateAvailable,
      fileChanged
    };
  }

  async applyGitHubUpdate(skillId) {
    const skill = this.registry.getSkill(skillId);
    if (!skill) throw Object.assign(new Error(`Skill "${skillId}" not found.`), { status: 404 });
    if (skill.sourceType !== 'github' || !skill.provenance?.url) {
      throw Object.assign(new Error(`Skill "${skillId}" is not a GitHub-imported skill.`), { status: 400 });
    }
    const check = await this.checkGitHubUpdate(skillId);
    if (!check.updateAvailable) {
      return { ok: true, updated: false, message: 'Skill is already at the latest upstream revision.', skill };
    }

    const res = await this.importFromGitHub({
      url: skill.provenance.url,
      ref: skill.provenance.ref || null,
      skillPaths: [skill.provenance.skillPath]
    });
    return {
      ok: true,
      updated: true,
      requiresReApproval: true,
      imported: res.imported
    };
  }

  /**
   * Securely imports a local SKILL.md directory/file OR uploaded text bundle.
   * Rejects symlinks/executables and stages skill as { approved: false, enabled: false }.
   */
  importFromLocal({ sourcePath = null, skillName = null, filename = null, content = null, references = [], examples = [] } = {}) {
    let rawMarkdown = '';
    const refPayloads = [];
    const exPayloads = [];
    const flaggedFiles = [];
    let inferredName = skillName || '';
    let originLabel = 'uploaded-file';

    if (sourcePath) {
      const resolvedSrc = path.resolve(String(sourcePath));
      if (!fs.existsSync(resolvedSrc)) {
        throw Object.assign(new Error(`Local skill path not found: ${resolvedSrc}`), { status: 404 });
      }
      const lstat = fs.lstatSync(resolvedSrc);
      if (lstat.isSymbolicLink()) {
        throw Object.assign(new Error('Symlinked local skill paths are rejected for security.'), { status: 400 });
      }
      originLabel = resolvedSrc;

      if (lstat.isDirectory()) {
        const skillMd = ensureInsideDir(resolvedSrc, path.join(resolvedSrc, 'SKILL.md'));
        if (!fs.existsSync(skillMd)) {
          throw Object.assign(new Error(`Directory "${resolvedSrc}" does not contain SKILL.md.`), { status: 400 });
        }
        const st = fs.lstatSync(skillMd);
        if (st.isSymbolicLink() || st.size > MAX_REMOTE_FILE_BYTES) {
          throw Object.assign(new Error('Local SKILL.md is a symlink or exceeds 256KB limit.'), { status: 400 });
        }
        rawMarkdown = fs.readFileSync(skillMd, 'utf8');
        inferredName = inferredName || path.basename(resolvedSrc);

        const collectLocalSub = (subName, targetArr) => {
          const subDir = path.join(resolvedSrc, subName);
          if (!fs.existsSync(subDir)) return;
          for (const ent of fs.readdirSync(subDir, { withFileTypes: true })) {
            const p = path.join(subDir, ent.name);
            if (!ent.isFile() || fs.lstatSync(p).isSymbolicLink()) continue;
            if (!ent.name.endsWith('.md')) {
              flaggedFiles.push(`${subName}/${ent.name}`);
              continue;
            }
            if (targetArr.length < MAX_LOCAL_FILES_PER_SKILL && fs.statSync(p).size <= MAX_REMOTE_FILE_BYTES) {
              targetArr.push({ name: ent.name, content: sanitizeUntrustedMarkdown(fs.readFileSync(p, 'utf8')) });
            }
          }
        };
        collectLocalSub('references', refPayloads);
        collectLocalSub('examples', exPayloads);

        for (const ent of fs.readdirSync(resolvedSrc, { withFileTypes: true })) {
          if (ent.isFile() && !ent.name.endsWith('.md')) flaggedFiles.push(ent.name);
        }
      } else {
        if (!resolvedSrc.endsWith('.md')) {
          throw Object.assign(new Error('Local skill file must be a .md / SKILL.md file.'), { status: 400 });
        }
        if (lstat.size > MAX_REMOTE_FILE_BYTES) {
          throw Object.assign(new Error('Local skill file exceeds 256KB limit.'), { status: 400 });
        }
        rawMarkdown = fs.readFileSync(resolvedSrc, 'utf8');
        inferredName = inferredName || path.basename(resolvedSrc, '.md');
      }
    } else if (typeof content === 'string' && content.trim()) {
      if (Buffer.byteLength(content, 'utf8') > MAX_REMOTE_FILE_BYTES) {
        throw Object.assign(new Error('Uploaded skill content exceeds 256KB limit.'), { status: 400 });
      }
      rawMarkdown = content;
      inferredName = inferredName || (filename ? path.basename(String(filename), path.extname(String(filename))) : '');
      for (const r of references || []) {
        if (r?.name && typeof r.content === 'string') {
          refPayloads.push({ name: path.basename(String(r.name)), content: sanitizeUntrustedMarkdown(r.content) });
        }
      }
      for (const ex of examples || []) {
        if (ex?.name && typeof ex.content === 'string') {
          exPayloads.push({ name: path.basename(String(ex.name)), content: sanitizeUntrustedMarkdown(ex.content) });
        }
      }
    } else {
      throw Object.assign(new Error('Provide either sourcePath or markdown content to import locally.'), { status: 400 });
    }

    const cleanRaw = sanitizeUntrustedMarkdown(rawMarkdown);
    const { frontmatter, body, hasFrontmatter } = parseFrontmatter(cleanRaw);
    let targetId = normalizeSkillSlug(frontmatter.name || inferredName || `local-skill-${Date.now().toString(36)}`);
    if (!isValidSkillId(targetId)) {
      targetId = normalizeSkillSlug(`local-${Date.now().toString(36)}`);
    }
    const existing = this.registry.getSkill(targetId);
    if (existing && existing.coreProtected) {
      targetId = normalizeSkillSlug(`local-${targetId}`);
    }

    const fm = {
      ...frontmatter,
      name: targetId,
      title: frontmatter.title || frontmatter.name || targetId,
      description: frontmatter.description || `Locally imported skill (${originLabel})`,
      category: frontmatter.category || 'imported',
      version: String(frontmatter.version || '1.0.0')
    };
    const serialized = hasFrontmatter ? serializeFrontmatter(fm, sanitizeUntrustedMarkdown(body)) : serializeFrontmatter(fm, cleanRaw);

    const targetDir = ensureInsideDir(this.registry.skillsDir, path.join(this.registry.skillsDir, targetId));
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(ensureInsideDir(targetDir, path.join(targetDir, 'SKILL.md')), serialized, 'utf8');

    if (refPayloads.length) {
      const refDir = ensureInsideDir(targetDir, path.join(targetDir, 'references'));
      fs.mkdirSync(refDir, { recursive: true });
      for (const r of refPayloads) {
        const fname = r.name.endsWith('.md') ? r.name : `${r.name}.md`;
        fs.writeFileSync(ensureInsideDir(refDir, path.join(refDir, fname)), r.content, 'utf8');
      }
    }
    if (exPayloads.length) {
      const exDir = ensureInsideDir(targetDir, path.join(targetDir, 'examples'));
      fs.mkdirSync(exDir, { recursive: true });
      for (const ex of exPayloads) {
        const fname = ex.name.endsWith('.md') ? ex.name : `${ex.name}.md`;
        fs.writeFileSync(ensureInsideDir(exDir, path.join(exDir, fname)), ex.content, 'utf8');
      }
    }

    this.registry.registerSkillMetadata(targetId, {
      trustLevel: 'untrusted',
      sourceType: 'local-import',
      approved: false,
      enabled: false,
      provenance: {
        provider: 'local',
        sourcePath: originLabel,
        importedAt: Date.now(),
        contentSha256: sha256(serialized)
      }
    });

    const security = scanSuspiciousContent(serialized, flaggedFiles);
    const stagedSkill = this.registry.getSkill(targetId);
    const depCheck = this._inspectDependenciesAndDuplicates(targetId, fm, sha256(serialized), null);

    return {
      ok: true,
      staged: true,
      requiresApproval: true,
      skill: stagedSkill,
      missingDependencies: depCheck.missingDependencies,
      securityWarnings: security.warnings,
      flaggedFiles
    };
  }
}

const defaultImporter = new SkillsImporter();

module.exports = {
  ALLOWED_GITHUB_HOSTS,
  SkillsImporter,
  defaultImporter,
  parseGitHubUrl,
  assertSafeRemoteUrl,
  browseGitHubRepo: opts => defaultImporter.browseGitHubRepo(opts),
  importFromGitHub: opts => defaultImporter.importFromGitHub(opts),
  checkGitHubUpdate: id => defaultImporter.checkGitHubUpdate(id),
  applyGitHubUpdate: id => defaultImporter.applyGitHubUpdate(id),
  importFromLocal: opts => defaultImporter.importFromLocal(opts)
};
