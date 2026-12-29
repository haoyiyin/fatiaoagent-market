import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  MAX_ARCHIVE_BYTES,
  MARKET_SCHEMA_VERSION,
  SAFE_BOT_SLUG,
  TOPIC_TO_KIND,
  isBlocked,
  parseSkillFrontmatter,
  validateArtifact,
  validateBotManifest,
  validateIconUrl,
  validateMultiPackageFile,
  validatePluginManifest,
  validateTaggedCatalog,
} from './schema.mjs';
import { TOPICS, keepUnnamed, searchAllTopics } from './search-topics.mjs';

export const READ = 1;
export const EXCLUDED_REPOS = new Set(['haoyiyin/fatiaoagent', 'haoyiyin/fatiaoagent-market']);

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_README_BYTES = 200 * 1024;

export function detectPlatformFromAssetName(name) {
  if (typeof name !== 'string') return 'any';
  const lower = name.toLowerCase();
  const exact = [
    'darwin-arm64',
    'darwin-x64',
    'win32-arm64',
    'win32-x64',
    'linux-arm64',
    'linux-x64',
  ];
  for (const platform of exact) {
    if (lower.includes(platform)) return platform;
  }
  if (/(darwin|macos|osx|mac)[-_ .]?(arm64|aarch64)/.test(lower)) return 'darwin-arm64';
  if (/(darwin|macos|osx|mac)[-_ .]?(x64|x86_64|amd64|intel)/.test(lower)) return 'darwin-x64';
  if (/(win32|windows|win)[-_ .]?(arm64|aarch64)/.test(lower)) return 'win32-arm64';
  if (/(win32|windows|win)[-_ .]?(x64|x86_64|amd64)/.test(lower)) return 'win32-x64';
  if (/linux[-_ .]?(arm64|aarch64)/.test(lower)) return 'linux-arm64';
  if (/linux[-_ .]?(x64|x86_64|amd64)/.test(lower)) return 'linux-x64';
  return 'any';
}

export function parseSha256Sums(text) {
  const result = {};
  if (typeof text !== 'string') return result;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const standard = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (standard) {
      let filename = standard[2].trim();
      if (filename.startsWith('./')) filename = filename.slice(2);
      result[filename] = standard[1].toLowerCase();
      continue;
    }
    const bsd = /^SHA256\s*\((.+)\)\s*=\s*([0-9a-fA-F]{64})$/i.exec(line);
    if (bsd) {
      result[bsd[1].trim()] = bsd[2].toLowerCase();
    }
  }
  Object.defineProperty(result, 'get', {
    value: (name) => result[name],
    enumerable: false,
  });
  Object.defineProperty(result, 'has', {
    value: (name) => Object.prototype.hasOwnProperty.call(result, name),
    enumerable: false,
  });
  return result;
}

export function readmeKeyFor(id, repo = '', subpath = '') {
  let base = String(id ?? '').trim();
  if (base.startsWith('github:')) base = base.slice(7);
  if (!base && repo) base = `${repo}${subpath ? `:${subpath}` : ''}`;
  base = base
    .replace(/\\/g, '/')
    .replace(/\/+/g, '__')
    .replace(/[:]+/g, '__')
    .replace(/[^A-Za-z0-9._@+-]+/g, '_')
    .replace(/_{3,}/g, '__')
    .replace(/^[_ .-]+|[_ .-]+$/g, '');
  if (!base) base = 'readme';
  if (base.length > 180) base = base.slice(0, 180).replace(/[_ .-]+$/g, '');
  return base || 'readme';
}

function responseStatus(res) {
  if (res && typeof res.status === 'number') return res.status;
  return res?.ok ? 200 : 0;
}

function responseOk(res) {
  if (res && res.ok !== undefined) return Boolean(res.ok);
  const status = responseStatus(res);
  return status >= 200 && status < 300;
}

async function readBody(res) {
  if (!res) return '';
  if (typeof res.text === 'function') {
    try {
      return await res.text();
    } catch {
      return '';
    }
  }
  if (typeof res.json === 'function') {
    try {
      return JSON.stringify(await res.json());
    } catch {
      return '';
    }
  }
  return typeof res.body === 'string' ? res.body : '';
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeHeaders(input) {
  if (!input) return {};
  if (typeof input.forEach === 'function' && typeof input.get === 'function') {
    const out = {};
    input.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  return { ...input };
}

function extractDigest(digest) {
  if (typeof digest !== 'string') return null;
  const match = /^sha256:([0-9a-fA-F]{64})$/i.exec(digest.trim());
  return match ? match[1].toLowerCase() : null;
}

function isArchiveAssetName(name) {
  if (typeof name !== 'string') return false;
  const lower = name.toLowerCase();
  return lower.endsWith('.tar.gz') || lower.endsWith('.tgz') || lower.endsWith('.zip');
}

function isChecksumAssetName(name) {
  if (typeof name !== 'string') return false;
  const base = name.split('/').pop().toLowerCase();
  return (
    /^(sha256sums?|checksums?|checksums\.txt)(\.txt)?$/.test(base) ||
    /\.(sha256|sha256sum|sha512|md5|sig)$/.test(base) ||
    /^sha256sums?(\.txt)?$/.test(base)
  );
}

function normalizeBotSlug(value) {
  const base = String(value ?? '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .slice(0, 64);
  if (!base || !SAFE_BOT_SLUG.test(base)) return null;
  return base;
}

function joinSubpath(subpath, file) {
  const clean = String(subpath ?? '').replace(/^\/+|\/+$/g, '');
  return clean ? `${clean}/${file}` : file;
}

async function mapPool(items, fn, limit) {
  const size = Math.max(1, Math.min(Number.isInteger(limit) && limit > 0 ? limit : 1, items.length || 1));
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: size }, () => worker()));
  return results;
}

function loadBlocked(opts) {
  if (opts.blocked && typeof opts.blocked === 'object') return opts.blocked;
  const repoRoot = opts.repoRoot ? path.resolve(opts.repoRoot) : ROOT_DIR;
  const blockedPath = path.join(repoRoot, 'blocked.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(blockedPath, 'utf8'));
    if (isPlainObject(parsed) && Array.isArray(parsed.rules)) return parsed;
  } catch {
    // Missing or malformed local blocked list behaves as an empty list.
  }
  return { version: 1, updated: new Date().toISOString(), rules: [] };
}

function loadPrevious(outDir) {
  const file = path.join(outDir, 'tagged.json');
  try {
    if (!fs.existsSync(file)) return { items: [], read: 0 };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isPlainObject(parsed)) return { items: [], read: 0 };
    return {
      items: Array.isArray(parsed.items) ? parsed.items.filter(isPlainObject) : [],
      read: Number.isInteger(parsed.read) ? parsed.read : 0,
    };
  } catch {
    return { items: [], read: 0 };
  }
}

export async function crawlTagged(opts = {}) {
  const requestedOutDir = opts.outDir ?? process.argv[2];
  if (!requestedOutDir) {
    return { ok: false, errors: ['outDir is required'], skipped: [], partial: false };
  }
  const outDir = path.resolve(String(requestedOutDir));
  const fetchFn = opts.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, errors: ['fetch is required'], skipped: [], partial: false };
  }

  const apiRoot = typeof opts.api === 'function'
    ? null
    : String(opts.api ?? 'https://api.github.com').replace(/\/+$/, '');
  const apiUrl = (pathname) => {
    if (typeof opts.api === 'function') return opts.api(pathname);
    return `${apiRoot}${pathname}`;
  };
  const rawRoot = typeof opts.raw === 'function'
    ? null
    : String(opts.raw ?? 'https://raw.githubusercontent.com').replace(/\/+$/, '');
  const rawUrl = (repo, sha, file) => {
    const relPath = `/${repo}/${sha}/${String(file).split('/').map(encodeURIComponent).join('/')}`;
    if (typeof opts.raw === 'function') return opts.raw(relPath);
    return `${rawRoot}${relPath}`;
  };
  const codeloadRoot = String(opts.codeload ?? 'https://codeload.github.com').replace(/\/+$/, '');
  const codeloadUrl = (repo, sha) => {
    if (typeof opts.codeload === 'function') return opts.codeload(repo, sha);
    return `${codeloadRoot}/${repo}/tar.gz/${sha}`;
  };

  const baseHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'fatiaoagent-market',
    ...normalizeHeaders(opts.headers),
  };
  if (opts.token && !baseHeaders.Authorization && !baseHeaders.authorization) {
    baseHeaders.Authorization = `Bearer ${opts.token}`;
  }

  const nowFn = () => {
    if (typeof opts.now === 'function') return Number(opts.now());
    if (typeof opts.now === 'number' && Number.isFinite(opts.now)) return opts.now;
    return Date.now();
  };
  const waitFn = opts.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  async function request(url, extraHeaders = {}) {
    return fetchFn(url, {
      headers: { ...baseHeaders, ...extraHeaders },
      redirect: 'follow',
    });
  }

  async function getApiJson(pathname, extraHeaders = {}) {
    try {
      const res = await request(apiUrl(pathname), extraHeaders);
      const status = responseStatus(res);
      if (!responseOk(res)) return { ok: false, status };
      const text = await readBody(res);
      try {
        return { ok: true, status, data: JSON.parse(text) };
      } catch {
        return { ok: false, status, error: 'invalid JSON' };
      }
    } catch (error) {
      return { ok: false, status: 0, error: error?.message ?? String(error) };
    }
  }

  async function fetchTextUrl(url) {
    try {
      const res = await request(url);
      if (!responseOk(res)) return null;
      return await readBody(res);
    } catch {
      return null;
    }
  }

  async function getRawFile(repo, sha, file) {
    try {
      const res = await request(rawUrl(repo, sha, file));
      const status = responseStatus(res);
      if (!responseOk(res)) return { ok: false, status };
      return { ok: true, status, text: await readBody(res) };
    } catch (error) {
      return { ok: false, status: 0, error: error?.message ?? String(error) };
    }
  }

  async function getCommitSha(repo, branch) {
    const url = apiUrl(`/repos/${repo}/commits/${encodeURIComponent(branch)}`);
    try {
      const res = await request(url, { Accept: 'application/vnd.github.sha' });
      const status = responseStatus(res);
      if (!responseOk(res)) return { ok: false, status };
      const body = (await readBody(res)).trim();
      if (/^[0-9a-fA-F]{7,64}$/.test(body)) return { ok: true, sha: body.toLowerCase() };
      try {
        const parsed = JSON.parse(body);
        if (typeof parsed?.sha === 'string' && /^[0-9a-fA-F]{7,64}$/.test(parsed.sha)) {
          return { ok: true, sha: parsed.sha.toLowerCase() };
        }
      } catch {
        // Not JSON; fall through.
      }
      return { ok: false, status, error: 'commit response did not contain a SHA' };
    } catch (error) {
      return { ok: false, status: 0, error: error?.message ?? String(error) };
    }
  }

  async function fetchLatestRelease(repo) {
    const result = await getApiJson(`/repos/${repo}/releases/latest`);
    if (!result.ok) return result.status === 404 ? { ok: true, release: null } : { ok: false, release: null };
    return { ok: true, release: result.data };
  }

  const blocked = loadBlocked(opts);
  const outDirPath = outDir;
  const readmesDir = path.join(outDirPath, 'readmes');
  const previous = loadPrevious(outDirPath);
  const previousItems = previous.items;
  const lastRead = previous.read;
  const beforeByRepo = new Map();
  const prevPushedByRepo = new Map();
  for (const item of previousItems) {
    const repoLower = String(item?.repo ?? '').toLowerCase();
    if (!repoLower) continue;
    if (!beforeByRepo.has(repoLower)) beforeByRepo.set(repoLower, []);
    beforeByRepo.get(repoLower).push(item);
    if (!prevPushedByRepo.has(repoLower)) {
      prevPushedByRepo.set(repoLower, item?.pushedAt ?? item?.pushed_at ?? '');
    }
  }

  const searchOpts = {
    fetch: opts.fetch,
    headers: baseHeaders,
    api: opts.api,
    wait: opts.wait,
    now: opts.now,
    atOnce: opts.searchAtOnce ?? 3,
    limitWait: opts.limitWait,
  };
  let searchResult;
  try {
    searchResult = typeof opts.searchAllTopics === 'function'
      ? await opts.searchAllTopics(searchOpts)
      : await searchAllTopics(searchOpts);
  } catch (error) {
    return {
      ok: false,
      errors: [`initial search failed: ${error?.message ?? String(error)}`],
      skipped: [],
      partial: true,
    };
  }
  if (!searchResult || !Array.isArray(searchResult.items)) {
    return {
      ok: false,
      errors: ['initial search failed: invalid search result'],
      skipped: [],
      partial: true,
    };
  }
  if (searchResult.partial && searchResult.items.length === 0) {
    return {
      ok: false,
      errors: ['initial search failed: no results returned'],
      skipped: [],
      partial: true,
    };
  }

  const skipped = [];
  const errors = [];
  const referencedReadmes = new Set();

  async function mirrorReadme(item, repoPushedAt, previousPushedAt) {
    const key = readmeKeyFor(item.id, item.repo, item.subpath);
    const dest = path.join(readmesDir, `${key}.md`);
    if (
      fs.existsSync(dest) &&
      previousPushedAt !== undefined &&
      previousPushedAt === repoPushedAt
    ) {
      referencedReadmes.add(key);
      return;
    }

    const candidates = [];
    if (item.subpath) candidates.push(`${item.subpath}/README.md`);
    candidates.push('README.md');
    if (item.kind === 'skill') {
      candidates.push(item.subpath ? `${item.subpath}/SKILL.md` : 'SKILL.md');
    }
    const uniqueCandidates = [...new Set(candidates)];
    for (const file of uniqueCandidates) {
      const raw = await getRawFile(item.repo, item.commitSha, file);
      if (!raw.ok) continue;
      const bytes = Buffer.from(raw.text, 'utf8');
      const output = bytes.length > MAX_README_BYTES ? bytes.subarray(0, MAX_README_BYTES) : bytes;
      fs.mkdirSync(readmesDir, { recursive: true });
      fs.writeFileSync(dest, output);
      referencedReadmes.add(key);
      return;
    }
  }

  async function evaluateCandidate(repo, fullName, commitSha, candidate, getRelease) {
    const subpath = candidate.subpath;
    const kind = candidate.kind;

    if (kind === 'skill') {
      const file = joinSubpath(subpath, 'SKILL.md');
      const raw = await getRawFile(fullName, commitSha, file);
      if (!raw.ok) return { ok: false, reason: `missing ${file}` };
      const parsed = parseSkillFrontmatter(raw.text);
      if (!parsed.ok) return { ok: false, reason: `invalid ${file}: ${parsed.error}` };
      const draft = {
        kind,
        slug: parsed.name,
        name: parsed.name,
        description: parsed.description,
        subpath,
      };
      if (parsed.nameZh !== undefined) draft.nameZh = parsed.nameZh;
      if (parsed.descriptionZh !== undefined) draft.descriptionZh = parsed.descriptionZh;
      if (parsed.version !== undefined) draft.version = parsed.version;
      if (parsed.license !== undefined) draft.license = parsed.license;
      if (parsed.tags !== undefined) draft.tags = parsed.tags;
      return { ok: true, draft };
    }

    if (kind === 'plugin') {
      const file = joinSubpath(subpath, 'plugin.json');
      const raw = await getRawFile(fullName, commitSha, file);
      if (!raw.ok) return { ok: false, reason: `missing ${file}` };
      let manifest;
      try {
        manifest = JSON.parse(raw.text);
      } catch {
        return { ok: false, reason: `invalid JSON in ${file}` };
      }
      const validation = validatePluginManifest(manifest);
      if (!validation.ok) return { ok: false, reason: `invalid ${file}: ${validation.error}` };
      const declared = Array.isArray(manifest.bricks) && manifest.bricks.length > 0 ? manifest.bricks : null;
      const brickFiles = {
        provider: ['provider.json'],
        tools: ['tools.json'],
        ui: ['ui/client.js'],
        i18n: ['locales.json', 'hostLocales.json', 'i18n.json'],
      };
      const filesToCheck = [];
      if (declared) {
        for (const brick of declared) filesToCheck.push(...(brickFiles[brick] ?? []));
      } else {
        filesToCheck.push('provider.json', 'tools.json', 'ui/client.js');
      }
      let brickFound = false;
      for (const brickFile of filesToCheck) {
        const rawBrick = await getRawFile(fullName, commitSha, joinSubpath(subpath, brickFile));
        if (rawBrick.ok) {
          brickFound = true;
          break;
        }
      }
      if (!brickFound) return { ok: false, reason: `missing plugin brick files for ${file}` };
      const draft = {
        kind,
        slug: manifest.id,
        name: manifest.name,
        description: manifest.description ?? '',
        version: manifest.version,
        permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
        capabilities: Object.keys(manifest.capabilities ?? {}),
        subpath,
      };
      if (manifest.nameEn !== undefined) draft.nameEn = manifest.nameEn;
      if (manifest.descriptionEn !== undefined) draft.descriptionEn = manifest.descriptionEn;
      if (manifest.bricks !== undefined) draft.bricks = manifest.bricks;
      return { ok: true, draft };
    }

    if (kind === 'bot') {
      const file = joinSubpath(subpath, 'bot.json');
      const raw = await getRawFile(fullName, commitSha, file);
      if (!raw.ok) return { ok: false, reason: `missing ${file}` };
      let manifest;
      try {
        manifest = JSON.parse(raw.text);
      } catch {
        return { ok: false, reason: `invalid JSON in ${file}` };
      }
      const validation = validateBotManifest(manifest);
      if (!validation.ok) return { ok: false, reason: `invalid ${file}: ${validation.error}` };
      const repoName = fullName.split('/')[1] ?? '';
      const sourceSlug = subpath ? String(subpath).split('/').filter(Boolean).pop() : repoName;
      const slug = normalizeBotSlug(sourceSlug);
      if (!slug) return { ok: false, reason: `invalid bot slug derived from ${String(sourceSlug)}` };
      const draft = {
        kind,
        slug,
        name: manifest.name,
        description: manifest.description ?? '',
        enabledSkills: manifest.enabledSkills,
        enabledPlugins: manifest.enabledPlugins,
        subpath,
      };
      if (manifest.soul !== undefined) draft.hasSoul = manifest.soul.length > 0;
      return { ok: true, draft };
    }

    return { ok: false, reason: `unsupported package kind: ${String(kind)}` };
  }

  async function resolveArtifacts(fullName, subpath, commitSha, getRelease) {
    if (subpath === '') {
      const releaseResult = await getRelease();
      const release = releaseResult?.release;
      if (release && !release.draft && !release.prerelease) {
        const assets = Array.isArray(release.assets) ? release.assets.filter(isPlainObject) : [];
        const archiveAssets = assets.filter((asset) => {
          const name = asset.name;
          if (!isArchiveAssetName(name) || isChecksumAssetName(name)) return false;
          if (asset.size !== undefined && asset.size !== null) {
            const sizeNum = Number(asset.size);
            if (!Number.isFinite(sizeNum) || sizeNum <= 0 || sizeNum > MAX_ARCHIVE_BYTES) return false;
          }
          return true;
        });
        const needsSums = archiveAssets.some((asset) => !extractDigest(asset.digest));
        let sums = null;
        if (needsSums) {
          const sumsAsset = assets.find((asset) => /^sha256sums(\.txt)?$/i.test(String(asset.name ?? '')));
          if (sumsAsset) {
            const sumsUrl = sumsAsset.browser_download_url ?? sumsAsset.download_url ?? sumsAsset.url;
            if (typeof sumsUrl === 'string' && sumsUrl) {
              const sumsText = await fetchTextUrl(sumsUrl);
              if (sumsText !== null) sums = parseSha256Sums(sumsText);
            }
          }
        }
        const artifacts = {};
        for (const asset of archiveAssets) {
          const name = String(asset.name);
          const platform = detectPlatformFromAssetName(name);
          if (artifacts[platform]) continue;
          const url = asset.browser_download_url ?? asset.download_url ?? '';
          if (typeof url !== 'string' || !url) continue;
          let sha256 = extractDigest(asset.digest);
          if (!sha256 && sums) {
            sha256 = sums[name] ?? sums[name.split('/').pop()] ?? null;
          }
          const artifact = {
            url,
            format: name.toLowerCase().endsWith('.zip') ? 'zip' : 'tar.gz',
            stripTopDir: false,
            releaseTag: release.tag_name ?? '',
          };
          if (sha256) artifact.sha256 = sha256;
          if (asset.size !== undefined && asset.size !== null) {
            const sizeNum = Number(asset.size);
            if (Number.isInteger(sizeNum) && sizeNum > 0 && sizeNum <= MAX_ARCHIVE_BYTES) {
              artifact.size = sizeNum;
            }
          }
          const checked = validateArtifact(artifact);
          if (!checked.ok) continue;
          artifacts[platform] = artifact;
        }
        if (Object.keys(artifacts).length > 0) return artifacts;
      }
    }
    return {
      any: {
        url: codeloadUrl(fullName, commitSha),
        format: 'tar.gz',
        stripTopDir: true,
      },
    };
  }

  async function processRepo(repo) {
    const fullName = String(repo.full_name ?? '');
    if (!fullName) return [];
    const repoLower = fullName.toLowerCase();
    const previousForRepo = beforeByRepo.get(repoLower);
    const previousPushedAt = beforeByRepo.has(repoLower) ? prevPushedByRepo.get(repoLower) : undefined;
    const stars = Number.isInteger(repo.stargazers_count) ? repo.stargazers_count : 0;
    const ownerLogin = typeof repo.owner === 'object' && repo.owner
      ? (repo.owner.login ?? fullName.split('/')[0])
      : fullName.split('/')[0];
    const ownerAvatar = typeof repo.owner === 'object' && repo.owner
      ? (repo.owner.avatar_url ?? '')
      : '';
    const pushedAt = repo.pushed_at ?? '';
    const repoDescription = repo.description ?? '';

    if (
      previousForRepo &&
      previousForRepo.length > 0 &&
      previousPushedAt === pushedAt &&
      lastRead === READ &&
      !isBlocked(fullName, '', blocked)
    ) {
      const reused = previousForRepo
        .filter((oldItem) => !isBlocked(fullName, oldItem.id ?? '', blocked))
        .map((oldItem) => ({
          ...oldItem,
          stars,
          ownerAvatar,
          repoDescription,
          pushedAt,
          icon: validateIconUrl(ownerAvatar) || (typeof oldItem.icon === 'string' ? oldItem.icon : ''),
        }));
      for (const item of reused) {
        await mirrorReadme(item, pushedAt, previousPushedAt);
      }
      return reused;
    }

    const branch = repo.default_branch ?? 'main';
    const commit = await getCommitSha(fullName, branch);
    if (!commit.ok) {
      errors.push(`failed to fetch HEAD commit for ${fullName}: ${commit.error ?? `HTTP ${commit.status}`}`);
      skipped.push({ repo: fullName, kind: 'repo', subpath: '', reason: 'failed to fetch HEAD commit' });
      return [];
    }
    const commitSha = commit.sha;

    const marketFile = await getRawFile(fullName, commitSha, 'fatiao-market.json');
    let candidates = [];
    if (marketFile.ok) {
      let parsed;
      try {
        parsed = JSON.parse(marketFile.text);
      } catch {
        skipped.push({
          repo: fullName,
          kind: 'repo',
          subpath: '',
          reason: 'invalid fatiao-market.json: invalid JSON',
        });
        return [];
      }
      const validation = validateMultiPackageFile(parsed);
      if (!validation.ok) {
        skipped.push({
          repo: fullName,
          kind: 'repo',
          subpath: '',
          reason: `invalid fatiao-market.json: ${validation.error}`,
        });
        return [];
      }
      candidates = validation.items.map((item) => ({ kind: item.kind, subpath: item.path }));
    } else if (marketFile.status === 404) {
      const topicList = Array.isArray(repo.matchedTopics)
        ? repo.matchedTopics
        : (Array.isArray(repo.topics) ? repo.topics : []);
      const kinds = [];
      for (const topic of topicList) {
        const kind = TOPIC_TO_KIND[topic];
        if (kind && !kinds.includes(kind)) kinds.push(kind);
      }
      candidates = kinds.map((kind) => ({ kind, subpath: '' }));
    } else {
      skipped.push({
        repo: fullName,
        kind: 'repo',
        subpath: '',
        reason: 'failed to fetch fatiao-market.json',
      });
      return [];
    }

    let releasePromise = null;
    const getRelease = () => {
      if (!releasePromise) releasePromise = fetchLatestRelease(fullName);
      return releasePromise;
    };

    const drafts = [];
    for (const candidate of candidates) {
      const result = await evaluateCandidate(repo, fullName, commitSha, candidate, getRelease);
      if (result.ok) {
        drafts.push(result.draft);
      } else {
        skipped.push({
          repo: fullName,
          kind: candidate.kind,
          subpath: candidate.subpath,
          reason: result.reason,
        });
      }
    }
    if (!drafts.length) return [];

    const rootCount = drafts.filter((draft) => draft.subpath === '').length;
    const seenIds = new Set();
    const items = [];
    for (const draft of drafts) {
      let id;
      if (draft.subpath !== '') id = `github:${fullName}:${draft.subpath}`;
      else id = rootCount > 1 ? `github:${fullName}:${draft.kind}` : `github:${fullName}`;
      if (seenIds.has(id)) id = `${id}:${draft.kind}`;
      seenIds.add(id);
      if (isBlocked(fullName, id, blocked)) {
        skipped.push({
          repo: fullName,
          kind: draft.kind,
          subpath: draft.subpath,
          reason: 'blocked by id rule',
        });
        continue;
      }

      const artifacts = await resolveArtifacts(fullName, draft.subpath, commitSha, getRelease);
      const item = {
        ...draft,
        id,
        repo: fullName,
        url: typeof repo.html_url === 'string' && repo.html_url
          ? repo.html_url
          : `https://github.com/${fullName}`,
        owner: ownerLogin,
        stars,
        commitSha,
        artifacts,
        icon: validateIconUrl(ownerAvatar),
        ownerAvatar,
        repoDescription,
        pushedAt,
      };
      items.push(item);
      await mirrorReadme(item, pushedAt, previousPushedAt);
    }
    return items;
  }

  const filteredRepos = searchResult.items.filter((repo) => {
    if (!repo || typeof repo !== 'object') return false;
    if (repo.archived || repo.fork) return false;
    const fullName = String(repo.full_name ?? '');
    if (!fullName) return false;
    if (EXCLUDED_REPOS.has(fullName.toLowerCase())) return false;
    if (isBlocked(fullName, '', blocked)) return false;
    return true;
  });

  const workers = Number.isInteger(opts.workers) && opts.workers > 0 ? opts.workers : 8;
  const repoResults = await mapPool(
    filteredRepos,
    async (repo) => {
      try {
        return await processRepo(repo);
      } catch (error) {
        const fullName = String(repo?.full_name ?? '');
        errors.push(`unexpected error for ${fullName}: ${error?.message ?? String(error)}`);
        skipped.push({
          repo: fullName,
          kind: 'repo',
          subpath: '',
          reason: `unexpected error: ${error?.message ?? String(error)}`,
        });
        return [];
      }
    },
    workers,
  );

  let items = repoResults.flat();
  const currentIds = new Set(items.map((item) => item.id));
  const searchedRepos = new Set(
    searchResult.items
      .map((repo) => String(repo?.full_name ?? '').toLowerCase())
      .filter(Boolean),
  );
  if (searchResult.partial) {
    items = keepUnnamed(items, previousItems, { repos: searchedRepos, blocked });
  }

  items.sort((a, b) => {
    const starsDiff = (Number(b.stars) || 0) - (Number(a.stars) || 0);
    if (starsDiff !== 0) return starsDiff;
    return String(a.id).localeCompare(String(b.id));
  });

  for (const item of items) {
    if (currentIds.has(item.id)) continue;
    const key = readmeKeyFor(item.id, item.repo, item.subpath);
    if (fs.existsSync(path.join(readmesDir, `${key}.md`))) referencedReadmes.add(key);
  }

  if (fs.existsSync(readmesDir)) {
    for (const entry of fs.readdirSync(readmesDir)) {
      if (!entry.endsWith('.md')) continue;
      const key = entry.slice(0, -3);
      if (!referencedReadmes.has(key)) {
        try {
          fs.unlinkSync(path.join(readmesDir, entry));
        } catch {
          // Ignore cleanup races.
        }
      }
    }
  }

  const generated = new Date(nowFn()).toISOString();
  const doc = {
    version: MARKET_SCHEMA_VERSION,
    read: READ,
    generated,
    items,
  };
  const validation = validateTaggedCatalog(doc);
  if (!validation.ok) {
    const messageList = validation.errors.map((error) => `tagged catalog validation: ${error}`);
    errors.push(...messageList);
    return {
      ok: false,
      generated,
      errors,
      skipped,
      partial: Boolean(searchResult.partial),
      counts: {
        repos: searchResult.items.length,
        items: items.length,
        skipped: skipped.length,
        errors: errors.length,
      },
    };
  }

  const report = {
    generated,
    counts: {
      repos: searchResult.items.length,
      items: items.length,
      skipped: skipped.length,
      errors: errors.length,
    },
    skipped,
    errors,
    partial: Boolean(searchResult.partial),
  };

  fs.mkdirSync(outDirPath, { recursive: true });
  fs.writeFileSync(path.join(outDirPath, 'tagged.json'), `${JSON.stringify(doc, null, 2)}\n`);
  fs.writeFileSync(path.join(outDirPath, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);

  return {
    ok: true,
    generated,
    counts: report.counts,
    skipped,
    errors,
    partial: report.partial,
    items,
    doc,
    report,
  };
}

async function main() {
  const outDir = process.argv[2];
  if (!outDir) {
    console.error('Usage: node scripts/crawl-tagged.mjs <outDir>');
    process.exitCode = 1;
    return;
  }
  const result = await crawlTagged({ outDir });
  if (!result.ok) {
    for (const error of result.errors ?? ['crawl failed']) console.error(error);
    process.exitCode = 1;
    return;
  }
  console.log(
    `Crawled ${result.counts?.items ?? 0} items from ${result.counts?.repos ?? 0} repositories` +
      `${result.partial ? ' (partial)' : ''}; skipped ${result.counts?.skipped ?? 0}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack ?? String(error));
    process.exitCode = 1;
  });
}
