import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MARKET_SCHEMA_VERSION,
  MAX_ARCHIVE_BYTES,
  MAX_ICON_URL_LEN,
  SAFE_BOT_SLUG,
  SAFE_SLUG,
  SEMVER,
  SHA256_HEX,
  TOPIC_TO_KIND,
  VALID_KINDS,
  VALID_PLATFORMS,
  isBlocked,
  isSafeHttpsUrl,
  isSafeRelPath,
  parseSkillFrontmatter,
  validateArtifact,
  validateBlockedList,
  validateBotManifest,
  validateIconUrl,
  validateMultiPackageFile,
  validateOfficialCatalog,
  validatePluginManifest,
  validateTaggedCatalog,
} from './schema.mjs';
import {
  CAP,
  LIMIT_WAIT,
  PER_PAGE,
  Partial,
  TOPICS,
  createdIn,
  keepUnnamed,
  limitedUntil,
  searchAllTopics,
  searchTopic,
  splitAt,
} from './search-topics.mjs';
import {
  EXCLUDED_REPOS,
  READ,
  crawlTagged,
  detectPlatformFromAssetName,
  parseSha256Sums,
  readmeKeyFor,
} from './crawl-tagged.mjs';

let assertions = 0;

function check(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
  assertions += 1;
}

function equal(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error(`Assertion failed: ${message}\n  expected: ${String(expected)}\n  actual: ${String(actual)}`);
  }
  assertions += 1;
}

function deepEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`Assertion failed: ${message}\n  expected: ${b}\n  actual: ${a}`);
  }
  assertions += 1;
}

function mockResponse(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const lower = {};
  for (const [key, value] of Object.entries(headers)) lower[key.toLowerCase()] = String(value);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: lower,
    async text() {
      return text;
    },
    async json() {
      return JSON.parse(text);
    },
  };
}

function filterForQuery(dataset, q) {
  const topicMatch = /topic:([^\s]+)/.exec(q);
  const topic = topicMatch ? topicMatch[1] : '';
  const createdMatch = /created:([^\s]+)\.\.([^\s]+)/.exec(q);
  const filtered = dataset.filter((repo) => {
    if (topic) {
      const topics = Array.isArray(repo.matchedTopics)
        ? repo.matchedTopics
        : (Array.isArray(repo.topics) ? repo.topics : []);
      if (!topics.includes(topic)) return false;
    }
    if (/archived:false/.test(q) && repo.archived) return false;
    if (/fork:false/.test(q) && repo.fork) return false;
    if (/\bstars:>0\b/.test(q) && !(Number(repo.stargazers_count) > 0)) return false;
    if (/\bstars:0\b/.test(q) && !(Number(repo.stargazers_count) === 0)) return false;
    if (createdMatch) {
      const lo = Date.parse(createdMatch[1]);
      const hi = Date.parse(createdMatch[2]);
      const time = Date.parse(repo.created_at);
      if (!(Number.isFinite(time) && time >= lo && time <= hi)) return false;
    }
    return true;
  });
  return filtered.sort((a, b) => {
    const starsDiff = (Number(b.stargazers_count) || 0) - (Number(a.stargazers_count) || 0);
    if (starsDiff !== 0) return starsDiff;
    return String(a.full_name).localeCompare(String(b.full_name));
  });
}

function makeSearchMock(dataset, options = {}) {
  const stats = { calls: [], queries: [] };
  async function fetch(url) {
    stats.calls.push(url);
    const parsed = new URL(url);
    const q = parsed.searchParams.get('q') ?? '';
    const page = Number(parsed.searchParams.get('page') ?? '1');
    stats.queries.push(q);
    if (options.onRequest) {
      const handled = await options.onRequest({ url, q, page, stats });
      if (handled) return handled;
    }
    if (options.failQuery && options.failQuery(q, page)) {
      if (options.throwOnFail) throw new Error('mock network failure');
      return mockResponse(500, { message: 'mock search failure' });
    }
    const items = filterForQuery(dataset, q);
    const total = items.length;
    const start = (page - 1) * PER_PAGE;
    return mockResponse(200, {
      total_count: total,
      incomplete_results: false,
      items: items.slice(start, start + PER_PAGE),
    });
  }
  return { fetch, stats };
}

function testSchema() {
  equal(MARKET_SCHEMA_VERSION, 1, 'schema version');
  equal(TOPIC_TO_KIND['fatiao-skill'], 'skill', 'topic skill mapping');
  equal(TOPIC_TO_KIND['fatiao-plugin'], 'plugin', 'topic plugin mapping');
  equal(TOPIC_TO_KIND['fatiao-bot'], 'bot', 'topic bot mapping');
  check(VALID_KINDS.includes('skill') && VALID_KINDS.includes('plugin') && VALID_KINDS.includes('bot'), 'valid kinds');
  check(VALID_PLATFORMS.includes('any') && VALID_PLATFORMS.includes('linux-arm64'), 'valid platforms');
  check(SAFE_SLUG.test('my-skill-1') && !SAFE_SLUG.test('MySkill'), 'safe slug');
  check(SAFE_BOT_SLUG.test('Bot_1-test') && !SAFE_BOT_SLUG.test('-bad'), 'safe bot slug');
  check(SEMVER.test('1.2.3-beta.1') && !SEMVER.test('1.2'), 'semver');
  check(SHA256_HEX.test('a'.repeat(64)) && !SHA256_HEX.test('A'.repeat(64)), 'sha256 regex');

  equal(isSafeRelPath('skills/demo'), 'skills/demo', 'safe rel path valid');
  equal(isSafeRelPath('../escape'), null, 'safe rel path rejects parent');
  equal(isSafeRelPath('/abs/path'), null, 'safe rel path rejects absolute');
  equal(isSafeRelPath('a//b'), null, 'safe rel path rejects empty segment');
  equal(isSafeRelPath('a/../b'), null, 'safe rel path rejects embedded parent');
  equal(isSafeRelPath('a b'), null, 'safe rel path rejects space');

  check(isSafeHttpsUrl('https://example.com/a.tar.gz?x=1'), 'safe https url');
  check(!isSafeHttpsUrl('http://example.com/a'), 'reject http url');
  const credUrl = `https://${'user'}:${'pass'}@${'example.com'}/a`;
  check(!isSafeHttpsUrl(credUrl), 'reject credentials in url');
  check(!isSafeHttpsUrl('https://example.com/line\nbreak'), 'reject control chars in url');
  check(!isSafeHttpsUrl(`https://example.com/${'a'.repeat(2100)}`), 'reject long url');

  equal(validateIconUrl('https://example.com/icon.png'), 'https://example.com/icon.png', 'valid icon');
  equal(validateIconUrl('data:image/png;base64,AAAA'), '', 'reject data icon');
  equal(validateIconUrl(`https://example.com/${'a'.repeat(MAX_ICON_URL_LEN)}`), '', 'reject oversized icon');

  const quotedSkill = [
    '---',
    'name: "quoted-skill"',
    'description: "Does things: nicely"',
    'nameZh: "引用技能"',
    'descriptionZh: "描述"',
    'version: "1.0.0"',
    'license: MIT',
    'tags: [demo, "two words"]',
    '---',
    '# Body',
  ].join('\n');
  const qf = parseSkillFrontmatter(quotedSkill);
  check(qf.ok, 'quoted frontmatter parses');
  equal(qf.name, 'quoted-skill', 'quoted frontmatter name');
  equal(qf.description, 'Does things: nicely', 'quoted frontmatter description');
  equal(qf.nameZh, '引用技能', 'quoted frontmatter nameZh');
  deepEqual(qf.tags, ['demo', 'two words'], 'inline array frontmatter');

  const foldedSkill = [
    '---',
    'name: folded-skill',
    'description: >',
    '  line one',
    '  line two',
    '',
    '  second paragraph',
    "nameZh: 'It''s folded'",
    '---',
  ].join('\n');
  const ff = parseSkillFrontmatter(foldedSkill);
  check(ff.ok, 'folded frontmatter parses');
  equal(ff.description, 'line one line two\nsecond paragraph', 'folded description');
  equal(ff.nameZh, "It's folded", 'single quoted escaped scalar');

  const literalSkill = ['---', 'name: literal-skill', 'description: |', '  first', '  second', '---'].join('\n');
  const lf = parseSkillFrontmatter(literalSkill);
  check(lf.ok, 'literal frontmatter parses');
  equal(lf.description, 'first\nsecond', 'literal description');

  check(!parseSkillFrontmatter('no frontmatter').ok, 'missing frontmatter fails');
  check(!parseSkillFrontmatter('---\nname: Bad_Name\ndescription: x\n---').ok, 'bad skill name fails');
  check(!parseSkillFrontmatter('---\nname: okay-name\ndescription: ""\n---').ok, 'empty skill description fails');
  check(!parseSkillFrontmatter(42).ok, 'non-string frontmatter fails');

  const validPlugin = {
    api: 2,
    id: 'demo-plugin',
    name: 'Demo Plugin',
    description: 'A demo plugin',
    nameEn: 'Demo Plugin',
    descriptionEn: 'A demo plugin',
    version: '1.2.3-beta.1',
    bricks: ['provider', 'tools', 'ui', 'i18n'],
    permissions: ['net.https', 'events.subscribe'],
    capabilities: { run: { input: 'text' } },
  };
  check(validatePluginManifest(validPlugin).ok, 'valid plugin manifest');
  check(!validatePluginManifest({ ...validPlugin, api: 1 }).ok, 'plugin api must be 2');
  check(!validatePluginManifest({ ...validPlugin, extra: true }).ok, 'plugin rejects unknown key');
  check(!validatePluginManifest({ ...validPlugin, id: 'Bad_id' }).ok, 'plugin rejects bad id');
  check(!validatePluginManifest({ ...validPlugin, version: '1.2' }).ok, 'plugin rejects bad semver');
  check(!validatePluginManifest({ ...validPlugin, bricks: ['unknown'] }).ok, 'plugin rejects unknown brick');
  check(!validatePluginManifest({ ...validPlugin, permissions: ['unknown'] }).ok, 'plugin rejects unknown permission');
  check(!validatePluginManifest({ ...validPlugin, capabilities: [] }).ok, 'plugin rejects array capabilities');
  check(!validatePluginManifest({ ...validPlugin, name: '' }).ok, 'plugin rejects empty name');

  const validBot = {
    version: 1,
    name: 'Demo Bot',
    description: 'A bot',
    soul: 'Friendly helper',
    avatar: 'https://example.com/avatar.png',
    enabledSkills: ['skill-one'],
    enabledPlugins: ['plugin-one'],
  };
  check(validateBotManifest(validBot).ok, 'valid bot manifest');
  check(validateBotManifest({ ...validBot, avatar: '🤖' }).ok, 'emoji bot avatar allowed');
  check(validateBotManifest({ ...validBot, avatar: 'preset:cat' }).ok, 'preset bot avatar allowed');
  check(!validateBotManifest({ ...validBot, version: 2 }).ok, 'bot version must be 1');
  check(!validateBotManifest({ ...validBot, avatar: 'file:///tmp/avatar.png' }).ok, 'bot rejects file avatar');
  check(!validateBotManifest({ ...validBot, avatar: '../avatar.png' }).ok, 'bot rejects parent avatar');
  check(!validateBotManifest({ ...validBot, avatar: '/tmp/avatar.png' }).ok, 'bot rejects absolute avatar');
  check(!validateBotManifest({ ...validBot, avatar: 'C:\\avatar.png' }).ok, 'bot rejects windows avatar');
  check(!validateBotManifest({ ...validBot, avatar: `data:image/png;base64,${'A'.repeat(17000)}` }).ok, 'bot rejects oversized data avatar');
  check(!validateBotManifest({ ...validBot, enabledSkills: ['Bad_Skill'] }).ok, 'bot rejects bad skill references');
  check(!validateBotManifest({ ...validBot, enabledPlugins: 'plugin-one' }).ok, 'bot requires plugin array');

  const validMulti = {
    version: 1,
    items: [
      { kind: 'skill', path: 'skills/a' },
      { kind: 'plugin', path: 'plugins/b' },
      { kind: 'bot', path: 'bots/c' },
    ],
  };
  const mv = validateMultiPackageFile(validMulti);
  check(mv.ok && mv.items.length === 3, 'valid multi-package file');
  check(!validateMultiPackageFile({ ...validMulti, version: 2 }).ok, 'multi-package version check');
  check(!validateMultiPackageFile({ version: 1, items: [] }).ok, 'multi-package requires items');
  check(!validateMultiPackageFile({ version: 1, items: [{ kind: 'skill', path: '../evil' }] }).ok, 'multi-package rejects parent path');
  check(!validateMultiPackageFile({ version: 1, items: [{ kind: 'skill', path: 'skills/a' }, { kind: 'skill', path: 'skills/a' }] }).ok, 'multi-package rejects duplicate');
  check(!validateMultiPackageFile({ version: 1, items: [{ kind: 'widget', path: 'x' }] }).ok, 'multi-package rejects bad kind');

  const validArtifactObj = {
    url: 'https://example.com/demo.tar.gz',
    format: 'tar.gz',
    sha256: 'a'.repeat(64),
    size: 1024,
    stripTopDir: true,
  };
  check(validateArtifact(validArtifactObj, { requireSha256: true, requireSize: true }).ok, 'valid artifact');
  check(!validateArtifact({ ...validArtifactObj, url: 'http://example.com/demo.tar.gz' }).ok, 'artifact rejects http');
  check(!validateArtifact({ ...validArtifactObj, format: 'rar' }).ok, 'artifact rejects bad format');
  check(!validateArtifact({ ...validArtifactObj, sha256: undefined }, { requireSha256: true }).ok, 'artifact requires sha when asked');
  check(!validateArtifact({ ...validArtifactObj, size: MAX_ARCHIVE_BYTES + 1 }).ok, 'artifact rejects oversized archive');

  const validOfficial = {
    version: 1,
    generated: '2026-12-29T00:00:00.000Z',
    items: [
      {
        id: 'official:demo-skill',
        kind: 'skill',
        slug: 'demo-skill',
        name: 'Demo Skill',
        version: '1.0.0',
        icon: 'https://example.com/icon.png',
        platforms: ['any', 'linux-x64'],
        steamItemId: '1416190',
        artifacts: {
          any: {
            url: 'https://example.com/demo.tar.gz',
            format: 'tar.gz',
            sha256: 'a'.repeat(64),
            size: 1024,
          },
        },
      },
    ],
  };
  check(validateOfficialCatalog(validOfficial).ok, 'valid official catalog');
  check(!validateOfficialCatalog({ ...validOfficial, version: 2 }).ok, 'official version invalid');
  check(!validateOfficialCatalog({ ...validOfficial, generated: 'not-a-date' }).ok, 'official generated invalid');
  const officialDup = structuredClone(validOfficial);
  officialDup.items.push(structuredClone(officialDup.items[0]));
  check(!validateOfficialCatalog(officialDup).ok, 'official duplicate id invalid');
  const officialNoSha = structuredClone(validOfficial);
  delete officialNoSha.items[0].artifacts.any.sha256;
  check(!validateOfficialCatalog(officialNoSha).ok, 'official artifact requires sha256');
  const officialNoSize = structuredClone(validOfficial);
  delete officialNoSize.items[0].artifacts.any.size;
  check(!validateOfficialCatalog(officialNoSize).ok, 'official artifact requires size');
  const officialDataIcon = structuredClone(validOfficial);
  officialDataIcon.items[0].icon = 'data:image/png;base64,AAAA';
  check(!validateOfficialCatalog(officialDataIcon).ok, 'official rejects data icon');
  const officialBadPlatform = structuredClone(validOfficial);
  officialBadPlatform.items[0].platforms = ['plan9'];
  check(!validateOfficialCatalog(officialBadPlatform).ok, 'official rejects invalid platform');
  const officialBadSteam = structuredClone(validOfficial);
  officialBadSteam.items[0].steamItemId = 'abc';
  check(!validateOfficialCatalog(officialBadSteam).ok, 'official rejects non-numeric steam id');

  const validTagged = {
    version: 1,
    read: 1,
    generated: '2026-12-29T00:00:00.000Z',
    items: [
      {
        id: 'github:acme/demo',
        kind: 'skill',
        slug: 'demo-skill',
        repo: 'acme/demo',
        url: 'https://github.com/acme/demo',
        owner: 'acme',
        stars: 10,
        commitSha: 'a'.repeat(40),
        icon: 'https://avatars.example/acme.png',
        artifacts: {
          any: {
            url: 'https://codeload.github.com/acme/demo/tar.gz/' + 'a'.repeat(40),
            format: 'tar.gz',
            stripTopDir: true,
          },
        },
      },
    ],
  };
  check(validateTaggedCatalog(validTagged).ok, 'valid tagged catalog');
  check(!validateTaggedCatalog({ ...validTagged, read: 0 }).ok, 'tagged read must be >= 1');
  check(!validateTaggedCatalog({ ...validTagged, generated: 'x' }).ok, 'tagged generated invalid');
  const taggedDup = structuredClone(validTagged);
  taggedDup.items.push(structuredClone(taggedDup.items[0]));
  check(!validateTaggedCatalog(taggedDup).ok, 'tagged duplicate id invalid');
  const taggedDataIcon = structuredClone(validTagged);
  taggedDataIcon.items[0].icon = 'data:image/png;base64,AAAA';
  check(!validateTaggedCatalog(taggedDataIcon).ok, 'tagged rejects data icon');
  check(!validateTaggedCatalog({ ...validTagged, items: [{ ...validTagged.items[0], commitSha: 'xyz' }] }).ok, 'tagged rejects bad commit sha');
  check(!validateTaggedCatalog({ ...validTagged, items: [{ ...validTagged.items[0], repo: 'bad repo' }] }).ok, 'tagged rejects bad repo');
  check(!validateTaggedCatalog({ ...validTagged, items: [{ ...validTagged.items[0], stars: -1 }] }).ok, 'tagged rejects negative stars');
  check(!validateTaggedCatalog({ ...validTagged, items: [{ ...validTagged.items[0], artifacts: {} }] }).ok, 'tagged rejects empty artifacts');

  const validBlocked = {
    version: 1,
    updated: '2026-12-29T00:00:00.000Z',
    rules: [
      { type: 'repo', value: 'Acme/Blocked', reason: 'test' },
      { type: 'owner', value: 'BadOwner' },
      { type: 'id', value: 'github:foo/bar:path', addedAt: '2026-01-01T00:00:00Z' },
    ],
  };
  check(validateBlockedList(validBlocked).ok, 'valid blocked list');
  check(!validateBlockedList({ ...validBlocked, version: 2 }).ok, 'blocked version invalid');
  check(!validateBlockedList({ version: 1, updated: '2026-01-01T00:00:00.000Z', rules: [{ type: 'bad', value: 'x' }] }).ok, 'blocked type invalid');
  check(!validateBlockedList({ version: 1, updated: '2026-01-01T00:00:00.000Z', rules: [{ type: 'repo', value: '' }] }).ok, 'blocked empty value invalid');

  check(isBlocked('acme/blocked', '', validBlocked), 'isBlocked repo matches case-insensitively');
  check(isBlocked('ACME/BLOCKED', '', validBlocked), 'isBlocked repo uppercase matches');
  check(isBlocked('badowner/anything', '', validBlocked), 'isBlocked owner matches case-insensitively');
  check(isBlocked('other/repo', 'github:foo/bar:path', validBlocked), 'isBlocked exact id matches');
  check(!isBlocked('other/repo', 'GITHUB:FOO/BAR:PATH', validBlocked), 'isBlocked id is exact');
  check(!isBlocked('good/repo', 'github:foo/bar', validBlocked), 'isBlocked unlisted repo allowed');
}

async function testSearchTopics() {
  equal(TOPICS.length, 3, 'three topics');
  equal(CAP, 1000, 'cap 1000');
  equal(LIMIT_WAIT, 65000, 'limit wait');

  equal(limitedUntil({ headers: { 'retry-after': '2' } }, 1000), 3000, 'limitedUntil retry-after');
  equal(limitedUntil({ headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '100' } }, 1000), 100000, 'limitedUntil reset');
  equal(limitedUntil({ headers: {} }, 1000), 0, 'limitedUntil no limit');
  equal(limitedUntil({ headers: { 'retry-after': '3' } }, 1000), 4000, 'limitedUntil seconds');

  check(createdIn('2024-01-01T00:00:00Z', '2024-02-01T00:00:00Z').startsWith('created:'), 'createdIn prefix');
  check(createdIn('2024-01-01T00:00:00Z', '2024-02-01T00:00:00Z').includes('..'), 'createdIn range');

  const baseMs = Date.parse('2020-01-01T00:00:00.000Z');
  const loClamp = baseMs;
  const hiClamp = baseMs + 10000;
  const clamped = splitAt([{ created_at: new Date(baseMs + 100).toISOString() }], loClamp, hiClamp);
  check(clamped >= loClamp + 2000 && clamped <= hiClamp - 2000, 'splitAt clamps to middle half');
  equal(splitAt([{ created_at: new Date(baseMs).toISOString() }], baseMs, baseMs + 1000), null, 'splitAt enforces minimum span');
  equal(splitAt([], loClamp, hiClamp), null, 'splitAt empty returns null');

  const kept = keepUnnamed(
    [{ id: 'a', repo: 'x/y' }],
    [{ id: 'b', repo: 'old/repo' }, { id: 'c', repo: 'x/y' }],
    { repos: new Set(['X/Y']) },
  );
  equal(kept.length, 2, 'keepUnnamed preserves unseen repo');
  check(kept.some((item) => item.id === 'b') && !kept.some((item) => item.id === 'c'), 'keepUnnamed drops searched repo');
  const keptBlocked = keepUnnamed(
    [],
    [{ id: 'b', repo: 'bad/repo' }],
    { repos: new Set(), blocked: { rules: [{ type: 'owner', value: 'bad' }] } },
  );
  equal(keptBlocked.length, 0, 'keepUnnamed drops blocked previous items');

  const dayMs = 86400000;
  const largeDataset = [];
  for (let i = 0; i < 1400; i += 1) {
    let stars;
    let dayOffset;
    if (i < 1300) {
      stars = 5000 - i;
      if (i === 0) dayOffset = 0;
      else if (i === 1) dayOffset = 1299;
      else dayOffset = (i * 997) % 1300;
    } else {
      stars = 0;
      dayOffset = (i * 137) % 1300;
    }
    largeDataset.push({
      full_name: `acme/s-${String(i).padStart(4, '0')}`,
      name: `s-${i}`,
      owner: { login: 'acme', avatar_url: 'https://avatars.example/acme.png' },
      html_url: `https://github.com/acme/s-${i}`,
      stargazers_count: stars,
      created_at: new Date(baseMs + dayOffset * dayMs).toISOString(),
      pushed_at: '2024-01-01T00:00:00Z',
      description: '',
      matchedTopics: ['fatiao-skill'],
      archived: false,
      fork: false,
      default_branch: 'main',
    });
  }
  const bigMock = makeSearchMock(largeDataset);
  const big = await searchTopic('fatiao-skill', {
    fetch: bigMock.fetch,
    wait: async () => {},
  });
  check(!big.partial, 'big search is complete');
  equal(big.items.length, 1400, 'big search recovers all items');
  check(bigMock.stats.queries.some((q) => q.includes('stars:>0')), 'big search splits stars:>0');
  check(bigMock.stats.queries.some((q) => q.includes('stars:0')), 'big search splits stars:0');
  check(bigMock.stats.queries.some((q) => q.includes('created:')), 'big search splits by created median');
  check(big.items.every((item) => Array.isArray(item.matchedTopics) && item.matchedTopics.includes('fatiao-skill')), 'search items carry matchedTopics');

  const dedupItems = [];
  for (let i = 0; i < 140; i += 1) {
    dedupItems.push({
      full_name: `dedup/r-${String(i).padStart(3, '0')}`,
      owner: { login: 'dedup' },
      html_url: `https://github.com/dedup/r-${i}`,
      stargazers_count: 100 - i,
      created_at: '2024-01-01T00:00:00Z',
      matchedTopics: ['fatiao-skill'],
      archived: false,
      fork: false,
    });
  }
  const dedupMock = {
    async fetch(url) {
      const parsed = new URL(url);
      const page = Number(parsed.searchParams.get('page') ?? '1');
      if (page === 1) {
        return mockResponse(200, {
          total_count: 150,
          incomplete_results: false,
          items: dedupItems.slice(0, 100),
        });
      }
      return mockResponse(200, {
        total_count: 150,
        incomplete_results: false,
        items: dedupItems.slice(90, 140),
      });
    },
  };
  const deduped = await searchTopic('fatiao-skill', { fetch: dedupMock.fetch, wait: async () => {} });
  equal(deduped.items.length, 140, 'search deduplicates overlapping pages');

  const waits = [];
  let rateCalls = 0;
  const rateFetch = async () => {
    rateCalls += 1;
    if (rateCalls === 1) {
      return mockResponse(429, { message: 'slow down' }, { 'retry-after': '1' });
    }
    return mockResponse(200, {
      total_count: 1,
      incomplete_results: false,
      items: [
        {
          full_name: 'rate/repo',
          owner: { login: 'rate' },
          html_url: 'https://github.com/rate/repo',
          stargazers_count: 1,
          created_at: '2024-01-01T00:00:00Z',
          matchedTopics: ['fatiao-skill'],
        },
      ],
    });
  };
  const rateResult = await searchTopic('fatiao-skill', {
    fetch: rateFetch,
    wait: async (ms) => {
      waits.push(ms);
    },
    now: () => 1_700_000_000_000,
  });
  equal(rateResult.items.length, 1, '429 retry succeeds');
  deepEqual(waits, [1000], '429 retry waits retry-after');
  check(!rateResult.partial, '429 retry result is complete');

  const partialDataset = [];
  for (let i = 0; i < 1200; i += 1) {
    partialDataset.push({
      full_name: `partial/r-${String(i).padStart(4, '0')}`,
      owner: { login: 'partial' },
      html_url: `https://github.com/partial/r-${i}`,
      stargazers_count: i < 200 ? 10 : 0,
      created_at: new Date(baseMs + (i % 500) * dayMs).toISOString(),
      matchedTopics: ['fatiao-skill'],
      archived: false,
      fork: false,
    });
  }
  const partialMock = makeSearchMock(partialDataset, {
    failQuery: (q) => /\bstars:0\b/.test(q),
  });
  const partialResult = await searchTopic('fatiao-skill', {
    fetch: partialMock.fetch,
    wait: async () => {},
  });
  check(partialResult.partial, 'slice error marks partial');
  equal(partialResult.items.length, 200, 'partial slice keeps successful items');

  const mergeDataset = [
    {
      full_name: 'merge/shared',
      owner: { login: 'merge' },
      html_url: 'https://github.com/merge/shared',
      stargazers_count: 10,
      created_at: '2024-01-01T00:00:00Z',
      matchedTopics: ['fatiao-skill', 'fatiao-plugin'],
    },
    {
      full_name: 'merge/skill',
      owner: { login: 'merge' },
      html_url: 'https://github.com/merge/skill',
      stargazers_count: 20,
      created_at: '2024-01-01T00:00:00Z',
      matchedTopics: ['fatiao-skill'],
    },
    {
      full_name: 'merge/plugin',
      owner: { login: 'merge' },
      html_url: 'https://github.com/merge/plugin',
      stargazers_count: 5,
      created_at: '2024-01-01T00:00:00Z',
      matchedTopics: ['fatiao-plugin'],
    },
    {
      full_name: 'merge/bot',
      owner: { login: 'merge' },
      html_url: 'https://github.com/merge/bot',
      stargazers_count: 1,
      created_at: '2024-01-01T00:00:00Z',
      matchedTopics: ['fatiao-bot'],
    },
  ];
  const mergeMock = makeSearchMock(mergeDataset);
  const merged = await searchAllTopics({ fetch: mergeMock.fetch, wait: async () => {} });
  check(!merged.partial, 'merge search complete');
  equal(merged.items.length, 4, 'searchAllTopics deduplicates repos');
  equal(merged.items[0].full_name, 'merge/skill', 'searchAllTopics sorts by stars desc');
  equal(merged.items[1].full_name, 'merge/shared', 'searchAllTopics star ordering second');
  const shared = merged.items.find((item) => item.full_name === 'merge/shared');
  deepEqual([...shared.matchedTopics].sort(), ['fatiao-plugin', 'fatiao-skill'], 'searchAllTopics merges matchedTopics');

  check(new Partial('x') instanceof Error, 'Partial is an Error');
  equal(EXCLUDED_REPOS.has('haoyiyin/fatiaoagent'), true, 'excluded main repo');
  equal(READ, 1, 'crawler read constant');
}

function makeCrawlWorld() {
  const commits = {
    'acme/skill-one': 'a'.repeat(40),
    'acme/plugin-one': 'b'.repeat(40),
    'acme/bot-one': 'c'.repeat(40),
    'acme/mono': 'd'.repeat(40),
    'acme/bad-skill': 'e'.repeat(40),
    'acme/no-manifest': 'f'.repeat(40),
    'blocked/repo-blocked': '1'.repeat(40),
    'blockedowner/foo': '2'.repeat(40),
    'acme/temp-skill': '3'.repeat(40),
  };
  const files = {};
  const setFile = (repo, file, content) => {
    files[`${repo}@${commits[repo]}/${file}`] = content;
  };
  const shaA = '1'.repeat(64);
  const shaB = '2'.repeat(64);
  const shaC = '4'.repeat(64);

  const repo = (fullName, topic, stars, pushedAt, extra = {}) => {
    const [owner, name] = fullName.split('/');
    return {
      full_name: fullName,
      name,
      owner: { login: owner, avatar_url: `https://avatars.example/${owner}.png` },
      html_url: `https://github.com/${fullName}`,
      description: `${fullName} description`,
      stargazers_count: stars,
      pushed_at: pushedAt,
      default_branch: 'main',
      archived: false,
      fork: false,
      created_at: '2024-01-01T00:00:00Z',
      matchedTopics: [topic],
      ...extra,
    };
  };

  const repos = [
    repo('acme/skill-one', 'fatiao-skill', 50, '2024-01-01T00:00:00Z'),
    repo('acme/plugin-one', 'fatiao-plugin', 30, '2024-01-01T00:00:00Z'),
    repo('acme/bot-one', 'fatiao-bot', 20, '2024-01-01T00:00:00Z'),
    repo('acme/mono', 'fatiao-skill', 15, '2024-01-02T00:00:00Z'),
    repo('acme/bad-skill', 'fatiao-skill', 10, '2024-01-03T00:00:00Z'),
    repo('acme/no-manifest', 'fatiao-plugin', 9, '2024-01-03T00:00:00Z'),
    repo('blocked/repo-blocked', 'fatiao-skill', 8, '2024-01-03T00:00:00Z'),
    repo('blockedowner/foo', 'fatiao-skill', 7, '2024-01-03T00:00:00Z'),
    repo('acme/temp-skill', 'fatiao-skill', 5, '2024-01-04T00:00:00Z'),
  ];

  setFile('acme/skill-one', 'SKILL.md', [
    '---',
    'name: skill-one',
    'description: "Skill one description"',
    'version: "1.2.3"',
    'license: MIT',
    'tags: [demo, test]',
    '---',
    '# Skill One',
  ].join('\n'));
  setFile('acme/skill-one', 'README.md', '# Skill one readme\n');

  setFile('acme/plugin-one', 'plugin.json', JSON.stringify({
    api: 2,
    id: 'plugin-one',
    name: 'Plugin One',
    description: 'Plugin one description',
    version: '1.0.0',
    bricks: ['provider', 'tools'],
    permissions: ['net.https'],
    capabilities: { run: {} },
  }));
  setFile('acme/plugin-one', 'provider.json', '{}');
  setFile('acme/plugin-one', 'README.md', '# Plugin one readme\n');

  setFile('acme/bot-one', 'bot.json', JSON.stringify({
    version: 1,
    name: 'Bot One',
    description: 'Bot one description',
    avatar: 'https://avatars.example/bot.png',
    enabledSkills: ['skill-one'],
    enabledPlugins: ['plugin-one'],
  }));
  setFile('acme/bot-one', 'README.md', '# Bot one readme\n');

  setFile('acme/mono', 'fatiao-market.json', JSON.stringify({
    version: 1,
    items: [
      { kind: 'skill', path: 'skills/helper' },
      { kind: 'plugin', path: 'plugins/tool' },
      { kind: 'bot', path: 'bots/assistant' },
    ],
  }));
  setFile('acme/mono', 'skills/helper/SKILL.md', '---\nname: helper-skill\ndescription: Helper skill\n---\n');
  setFile('acme/mono', 'skills/helper/README.md', '# Helper skill readme\n');
  setFile('acme/mono', 'plugins/tool/plugin.json', JSON.stringify({
    api: 2,
    id: 'tool-plugin',
    name: 'Tool Plugin',
    description: 'Tool plugin description',
    version: '2.0.0',
    bricks: ['ui'],
  }));
  setFile('acme/mono', 'plugins/tool/ui/client.js', '// ui brick\n');
  setFile('acme/mono', 'plugins/tool/README.md', '# Tool plugin readme\n');
  setFile('acme/mono', 'bots/assistant/bot.json', JSON.stringify({
    version: 1,
    name: 'Assistant',
    description: 'Assistant description',
    enabledSkills: [],
    enabledPlugins: [],
  }));
  setFile('acme/mono', 'bots/assistant/README.md', '# Assistant readme\n');

  setFile('acme/bad-skill', 'SKILL.md', '---\nname: Bad_Slug\ndescription: nope\n---\n');
  setFile('acme/bad-skill', 'README.md', '# bad\n');
  setFile('acme/no-manifest', 'README.md', '# no manifest\n');
  setFile('blocked/repo-blocked', 'SKILL.md', '---\nname: blocked-skill\ndescription: nope\n---\n');
  setFile('blockedowner/foo', 'SKILL.md', '---\nname: blocked-owner-skill\ndescription: nope\n---\n');
  setFile('acme/temp-skill', 'SKILL.md', '---\nname: temp-skill\ndescription: Temporary skill\n---\n');
  setFile('acme/temp-skill', 'README.md', '# Temp readme\n');

  const releases = {
    'acme/skill-one': {
      tag_name: 'v1.2.3',
      draft: false,
      prerelease: false,
      assets: [
        {
          name: 'skill-one-darwin-arm64.tar.gz',
          size: 1234,
          digest: `sha256:${shaA}`,
          browser_download_url: 'https://assets.example/acme/skill-one/skill-one-darwin-arm64.tar.gz',
        },
        {
          name: 'skill-one-linux-x64.zip',
          size: 2345,
          browser_download_url: 'https://assets.example/acme/skill-one/skill-one-linux-x64.zip',
        },
        {
          name: 'skill-one-win32-arm64.tar.gz',
          size: 3456,
          digest: `sha256:${shaB}`,
          browser_download_url: 'https://assets.example/acme/skill-one/skill-one-win32-arm64.tar.gz',
        },
        {
          name: 'skill-one-linux-arm64.tar.gz',
          size: MAX_ARCHIVE_BYTES + 1,
          digest: `sha256:${'9'.repeat(64)}`,
          browser_download_url: 'https://assets.example/acme/skill-one/skill-one-linux-arm64.tar.gz',
        },
        {
          name: 'SHA256SUMS.txt',
          size: 100,
          browser_download_url: 'https://assets.example/acme/skill-one/SHA256SUMS.txt',
        },
      ],
    },
  };
  const assetTexts = {
    'https://assets.example/acme/skill-one/SHA256SUMS.txt': `${shaC}  skill-one-linux-x64.zip\n`,
  };
  const blocked = {
    version: 1,
    updated: '2026-12-29T00:00:00.000Z',
    rules: [
      { type: 'repo', value: 'BLOCKED/Repo-Blocked', reason: 'repo rule' },
      { type: 'owner', value: 'BlockedOwner', reason: 'owner rule' },
    ],
  };

  const blankStats = () => ({
    total: 0,
    search: 0,
    commit: 0,
    raw: 0,
    release: 0,
    assets: 0,
    commitRepos: [],
    queries: [],
  });
  const world = {
    repos,
    commits,
    files,
    releases,
    assetTexts,
    blocked,
    stats: blankStats(),
    failTopic: null,
    failAll: false,
  };
  world.resetStats = () => {
    world.stats = blankStats();
  };
  world.fetch = async (url) => {
    const parsed = new URL(url);
    const host = parsed.hostname;
    world.stats.total += 1;

    if (host === 'api.github.com') {
      if (parsed.pathname === '/search/repositories') {
        world.stats.search += 1;
        const q = parsed.searchParams.get('q') ?? '';
        const page = Number(parsed.searchParams.get('page') ?? '1');
        world.stats.queries.push(q);
        if (world.failAll || (world.failTopic && q.includes(`topic:${world.failTopic}`))) {
          return mockResponse(500, { message: 'mock search failure' });
        }
        const items = filterForQuery(world.repos, q);
        const start = (page - 1) * PER_PAGE;
        return mockResponse(200, {
          total_count: items.length,
          incomplete_results: false,
          items: items.slice(start, start + PER_PAGE),
        });
      }
      if (/\/releases\/latest$/.test(parsed.pathname)) {
        world.stats.release += 1;
        const match = /^\/repos\/([^/]+\/[^/]+)\/releases\/latest$/.exec(parsed.pathname);
        const repoName = match ? match[1] : '';
        const release = world.releases[repoName];
        if (!release) return mockResponse(404, { message: 'Not Found' });
        return mockResponse(200, release);
      }
      const commitMatch = /^\/repos\/([^/]+\/[^/]+)\/commits\//.exec(parsed.pathname);
      if (commitMatch) {
        world.stats.commit += 1;
        const repoName = commitMatch[1];
        world.stats.commitRepos.push(repoName);
        const sha = world.commits[repoName];
        if (!sha) return mockResponse(404, { message: 'Not Found' });
        return mockResponse(200, sha, { 'content-type': 'text/plain' });
      }
      return mockResponse(404, { message: 'Not Found' });
    }

    if (host === 'raw.githubusercontent.com') {
      world.stats.raw += 1;
      const parts = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if (parts.length < 4) return mockResponse(404, 'Not Found');
      const repoName = `${parts[0]}/${parts[1]}`;
      const sha = parts[2];
      const file = parts.slice(3).join('/');
      const key = `${repoName}@${sha}/${file}`;
      if (Object.prototype.hasOwnProperty.call(world.files, key)) {
        return mockResponse(200, world.files[key], { 'content-type': 'text/plain' });
      }
      return mockResponse(404, 'Not Found');
    }

    if (host === 'assets.example') {
      world.stats.assets += 1;
      if (Object.prototype.hasOwnProperty.call(world.assetTexts, url)) {
        return mockResponse(200, world.assetTexts[url], { 'content-type': 'text/plain' });
      }
      return mockResponse(404, 'Not Found');
    }

    return mockResponse(404, 'Not Found');
  };
  return world;
}

async function testCrawlTagged(tmpRoot) {
  equal(detectPlatformFromAssetName('demo-darwin-arm64.tar.gz'), 'darwin-arm64', 'asset platform darwin arm64');
  equal(detectPlatformFromAssetName('demo-linux-x64.zip'), 'linux-x64', 'asset platform linux x64');
  equal(detectPlatformFromAssetName('demo-win32-arm64.tar.gz'), 'win32-arm64', 'asset platform win arm64');
  equal(detectPlatformFromAssetName('demo-win32-x64.zip'), 'win32-x64', 'asset platform win x64');
  equal(detectPlatformFromAssetName('demo-macos-x64.tgz'), 'darwin-x64', 'asset platform mac alias');
  equal(detectPlatformFromAssetName('demo-any.tar.gz'), 'any', 'asset platform default any');

  const sums = parseSha256Sums([
    `${'a'.repeat(64)}  first.tar.gz`,
    `${'b'.repeat(64)} *second.zip`,
    `SHA256 (third.tgz) = ${'c'.repeat(64)}`,
    '# comment',
  ].join('\n'));
  equal(sums['first.tar.gz'], 'a'.repeat(64), 'sha256sums standard line');
  equal(sums['second.zip'], 'b'.repeat(64), 'sha256sums binary marker line');
  equal(sums['third.tgz'], 'c'.repeat(64), 'sha256sums BSD line');

  const key = readmeKeyFor('github:acme/skill-one', 'acme/skill-one', '');
  check(key.length > 0 && !key.includes('/') && !key.includes(':'), 'readmeKeyFor is filesystem safe');
  equal(readmeKeyFor('github:acme/mono:skills/helper'), 'acme__mono__skills__helper', 'readmeKeyFor monorepo key');

  const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'crawl-'));
  const world = makeCrawlWorld();
  const fixedNow = () => Date.parse('2026-12-29T00:00:00.000Z');

  world.resetStats();
  const run1 = await crawlTagged({
    outDir: tmpDir,
    fetch: world.fetch,
    blocked: world.blocked,
    wait: async () => {},
    now: fixedNow,
  });
  check(run1.ok, 'crawl run 1 ok');
  check(!run1.partial, 'crawl run 1 complete');
  equal(run1.items.length, 7, 'crawl run 1 item count');
  check(world.stats.search > 0 && world.stats.commit > 0 && world.stats.raw > 0 && world.stats.release > 0, 'crawl run 1 fetched repo details');
  check(world.stats.commitRepos.includes('acme/skill-one'), 'skill repo inspected');
  check(!world.stats.commitRepos.includes('blocked/repo-blocked'), 'blocked repo skipped before detail fetch');
  check(!world.stats.commitRepos.includes('blockedowner/foo'), 'blocked owner skipped before detail fetch');

  const byId = new Map(run1.items.map((item) => [item.id, item]));
  const skillItem = byId.get('github:acme/skill-one');
  check(Boolean(skillItem), 'root skill item exists');
  equal(skillItem.kind, 'skill', 'skill item kind');
  equal(skillItem.slug, 'skill-one', 'skill item slug');
  deepEqual(skillItem.tags, ['demo', 'test'], 'skill item tags');
  equal(skillItem.icon, 'https://avatars.example/acme.png', 'skill item icon https');
  equal(skillItem.artifacts['darwin-arm64'].format, 'tar.gz', 'release tar.gz format');
  equal(skillItem.artifacts['darwin-arm64'].stripTopDir, false, 'release keeps top dir');
  equal(skillItem.artifacts['darwin-arm64'].size, 1234, 'release asset size');
  equal(skillItem.artifacts['darwin-arm64'].sha256, '1'.repeat(64), 'release digest sha256');
  equal(skillItem.artifacts['darwin-arm64'].releaseTag, 'v1.2.3', 'release tag recorded');
  equal(skillItem.artifacts['linux-x64'].format, 'zip', 'release zip format');
  equal(skillItem.artifacts['linux-x64'].sha256, '4'.repeat(64), 'SHA256SUMS digest applied');
  equal(skillItem.artifacts['linux-x64'].size, 2345, 'zip asset size');
  equal(skillItem.artifacts['win32-arm64'].sha256, '2'.repeat(64), 'second digest asset');
  check(skillItem.artifacts['linux-arm64'] === undefined, 'oversized release asset ignored');

  const pluginItem = byId.get('github:acme/plugin-one');
  check(Boolean(pluginItem), 'root plugin item exists');
  equal(pluginItem.kind, 'plugin', 'plugin item kind');
  equal(pluginItem.slug, 'plugin-one', 'plugin item slug');
  deepEqual(pluginItem.permissions, ['net.https'], 'plugin permissions extracted');
  deepEqual(pluginItem.capabilities, ['run'], 'plugin capabilities extracted');
  const pluginSha = world.commits['acme/plugin-one'];
  equal(pluginItem.artifacts.any.url, `https://codeload.github.com/acme/plugin-one/tar.gz/${pluginSha}`, 'plugin commit tarball fallback');
  equal(pluginItem.artifacts.any.format, 'tar.gz', 'plugin fallback format');
  equal(pluginItem.artifacts.any.stripTopDir, true, 'plugin fallback stripTopDir');
  check(pluginItem.artifacts.any.sha256 === undefined, 'plugin fallback omits digest');

  const botItem = byId.get('github:acme/bot-one');
  check(Boolean(botItem), 'root bot item exists');
  equal(botItem.kind, 'bot', 'bot item kind');
  equal(botItem.slug, 'bot-one', 'bot item slug');
  equal(botItem.name, 'Bot One', 'bot item name');

  check(byId.has('github:acme/mono:skills/helper'), 'monorepo skill id');
  check(byId.has('github:acme/mono:plugins/tool'), 'monorepo plugin id');
  check(byId.has('github:acme/mono:bots/assistant'), 'monorepo bot id');
  const monoSpan = world.commits['acme/mono'];
  const monoSkill = byId.get('github:acme/mono:skills/helper');
  equal(monoSkill.slug, 'helper-skill', 'monorepo skill slug');
  equal(monoSkill.artifacts.any.url, `https://codeload.github.com/acme/mono/tar.gz/${monoSpan}`, 'monorepo skill fallback');
  const monoPlugin = byId.get('github:acme/mono:plugins/tool');
  equal(monoPlugin.slug, 'tool-plugin', 'monorepo plugin slug');
  check(monoPlugin.artifacts.any.url.includes(monoSpan), 'monorepo plugin fallback uses subpath commit tarball');
  const monoBot = byId.get('github:acme/mono:bots/assistant');
  equal(monoBot.slug, 'assistant', 'monorepo bot slug');
  check(monoBot.artifacts.any.url.includes(monoSpan), 'monorepo bot fallback uses commit tarball');

  check(!byId.has('github:acme/bad-skill'), 'invalid skill excluded');
  check(!byId.has('github:acme/no-manifest'), 'missing manifest excluded');
  check(!byId.has('github:blocked/repo-blocked'), 'blocked repo excluded');
  check(!byId.has('github:blockedowner/foo'), 'blocked owner excluded');
  const skippedBad = run1.skipped.find((entry) => entry.repo === 'acme/bad-skill');
  check(Boolean(skippedBad) && skippedBad.kind === 'skill' && skippedBad.reason.includes('invalid'), 'invalid skill recorded in skipped');
  const skippedMissing = run1.skipped.find((entry) => entry.repo === 'acme/no-manifest');
  check(Boolean(skippedMissing) && skippedMissing.reason.includes('missing plugin.json'), 'missing manifest recorded in skipped');
  check(run1.errors.length === 0, 'crawl run 1 has no unexpected errors');

  const report1 = JSON.parse(fs.readFileSync(path.join(tmpDir, 'report.json'), 'utf8'));
  check(typeof report1.generated === 'string' && report1.generated.length > 0, 'report has generated timestamp');
  check(report1.partial === false, 'report partial false');
  check(Array.isArray(report1.skipped) && report1.skipped.length >= 2, 'report lists skipped repos');
  check(report1.counts.items === 7, 'report counts items');
  const tagged1 = JSON.parse(fs.readFileSync(path.join(tmpDir, 'tagged.json'), 'utf8'));
  check(tagged1.version === 1 && tagged1.read === 1 && tagged1.items.length === 7, 'tagged file written correctly');

  const readmesDir = path.join(tmpDir, 'readmes');
  const readmePath = (item) => path.join(readmesDir, `${readmeKeyFor(item.id, item.repo, item.subpath)}.md`);
  for (const item of run1.items) {
    check(fs.existsSync(readmePath(item)), `README mirrored for ${item.id}`);
  }
  check(fs.readFileSync(readmePath(skillItem), 'utf8').includes('Skill one readme'), 'README content mirrored');
  const tempItem1 = byId.get('github:acme/temp-skill');
  check(Boolean(tempItem1), 'temp repo present in run 1');
  const tempReadme = readmePath(tempItem1);
  check(fs.existsSync(tempReadme), 'temp README exists in run 1');

  // Incremental run: same pushed_at and READ means no commit/raw/release fetches.
  world.repos = world.repos.filter((entry) => !['acme/bad-skill', 'acme/no-manifest'].includes(entry.full_name));
  world.repos.find((entry) => entry.full_name === 'acme/skill-one').stargazers_count = 77;
  world.resetStats();
  const run2 = await crawlTagged({
    outDir: tmpDir,
    fetch: world.fetch,
    blocked: world.blocked,
    wait: async () => {},
    now: fixedNow,
  });
  check(run2.ok && !run2.partial, 'incremental crawl ok');
  equal(run2.items.length, 7, 'incremental crawl item count');
  equal(run2.items.find((item) => item.id === 'github:acme/skill-one').stars, 77, 'incremental crawl refreshes stars');
  equal(world.stats.commit, 0, 'incremental crawl skips commit fetches');
  equal(world.stats.raw, 0, 'incremental crawl skips raw fetches');
  equal(world.stats.release, 0, 'incremental crawl skips release fetches');
  equal(world.stats.total, world.stats.search, 'incremental crawl only calls search API');
  check(world.stats.total < 20, 'incremental crawl call count drops sharply');
  check(fs.existsSync(readmePath(skillItem)), 'incremental crawl retains README');

  // Full run without temp-skill: orphan README is swept.
  world.repos = world.repos.filter((entry) => entry.full_name !== 'acme/temp-skill');
  world.resetStats();
  const run3 = await crawlTagged({
    outDir: tmpDir,
    fetch: world.fetch,
    blocked: world.blocked,
    wait: async () => {},
    now: fixedNow,
  });
  check(run3.ok && !run3.partial, 'orphan sweep run ok');
  equal(run3.items.length, 6, 'removed repo drops from tagged catalog');
  check(!run3.items.some((item) => item.repo === 'acme/temp-skill'), 'removed repo absent');
  check(!fs.existsSync(tempReadme), 'orphan README swept');
  for (const item of run3.items) {
    check(fs.existsSync(readmePath(item)), `README retained for ${item.id}`);
  }
  equal(fs.readdirSync(readmesDir).filter((name) => name.endsWith('.md')).length, 6, 'readme directory has no orphans');

  // Partial search: previous bot item whose repo was not in this search is preserved.
  world.repos = world.repos.filter((entry) => entry.full_name !== 'acme/bot-one');
  world.failTopic = 'fatiao-bot';
  world.resetStats();
  const run4 = await crawlTagged({
    outDir: tmpDir,
    fetch: world.fetch,
    blocked: world.blocked,
    wait: async () => {},
    now: fixedNow,
  });
  check(run4.ok, 'partial crawl still succeeds');
  check(run4.partial === true, 'partial crawl marked partial');
  equal(run4.items.length, 6, 'partial crawl preserves previous item');
  const preservedBot = run4.items.find((item) => item.id === 'github:acme/bot-one');
  check(Boolean(preservedBot), 'previous bot preserved on partial search');
  check(fs.existsSync(readmePath(preservedBot)), 'preserved bot README retained');
  const report4 = JSON.parse(fs.readFileSync(path.join(tmpDir, 'report.json'), 'utf8'));
  equal(report4.partial, true, 'partial report flag written');
  equal(world.stats.commit, 0, 'partial cached repositories do not refetch details');

  // Complete initial search failure must not overwrite existing tagged.json.
  world.failTopic = null;
  world.failAll = true;
  const taggedBefore = fs.readFileSync(path.join(tmpDir, 'tagged.json'), 'utf8');
  world.resetStats();
  const failed = await crawlTagged({
    outDir: tmpDir,
    fetch: world.fetch,
    blocked: world.blocked,
    wait: async () => {},
    now: fixedNow,
  });
  check(failed.ok === false, 'complete search failure returns not ok');
  equal(fs.readFileSync(path.join(tmpDir, 'tagged.json'), 'utf8'), taggedBefore, 'failed crawl does not overwrite tagged.json');
  world.failAll = false;
}

function testMutations() {
  const official = {
    version: 1,
    generated: '2026-12-29T00:00:00.000Z',
    items: [
      {
        id: 'official:demo-skill',
        kind: 'skill',
        slug: 'demo-skill',
        name: 'Demo Skill',
        version: '1.0.0',
        artifacts: {
          any: {
            url: 'https://example.com/demo.tar.gz',
            format: 'tar.gz',
            sha256: 'a'.repeat(64),
            size: 1024,
          },
        },
      },
    ],
  };
  check(validateOfficialCatalog(official).ok, 'mutation baseline official valid');
  const badOfficial = structuredClone(official);
  badOfficial.items[0].artifacts.any.sha256 = 'not-hex';
  check(validateOfficialCatalog(badOfficial).ok === false, 'mutated official sha makes validation fail');
  const badOfficialIcon = structuredClone(official);
  badOfficialIcon.items[0].icon = 'data:image/png;base64,AAAA';
  check(validateOfficialCatalog(badOfficialIcon).ok === false, 'injected data icon makes validation fail');

  const tagged = {
    version: 1,
    read: 1,
    generated: '2026-12-29T00:00:00.000Z',
    items: [
      {
        id: 'github:acme/demo',
        kind: 'skill',
        slug: 'demo-skill',
        repo: 'acme/demo',
        url: 'https://github.com/acme/demo',
        owner: 'acme',
        stars: 1,
        commitSha: 'a'.repeat(40),
        artifacts: {
          any: {
            url: 'https://codeload.github.com/acme/demo/tar.gz/' + 'a'.repeat(40),
            format: 'tar.gz',
            stripTopDir: true,
          },
        },
      },
    ],
  };
  check(validateTaggedCatalog(tagged).ok, 'mutation baseline tagged valid');
  const badTagged = structuredClone(tagged);
  badTagged.items[0].icon = 'data:image/png;base64,AAAA';
  check(validateTaggedCatalog(badTagged).ok === false, 'injected tagged data icon fails');
  const badTaggedSha = structuredClone(tagged);
  badTaggedSha.items[0].commitSha = '123';
  check(validateTaggedCatalog(badTaggedSha).ok === false, 'mutated commitSha makes validation fail');
}

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function testDistWorkflow() {
  const workflowPath = path.join(ROOT_DIR, '.github', 'workflows', 'crawl-tagged.yml');
  check(fs.existsSync(workflowPath), 'crawl-tagged workflow exists');
  const text = fs.readFileSync(workflowPath, 'utf8');
  check(/checkout --orphan dist/.test(text), 'workflow creates an orphan dist branch');
  check(/rm -rf --ignore-unmatch \./.test(text), 'workflow clears inherited main files in the orphan worktree');
  check(/if \[ -d readmes \]/.test(text), 'workflow stages readmes only when the directory exists');
  check(/git add -A tagged\.json report\.json/.test(text), 'workflow stages tagged.json and report.json');
  const lines = text.split('\n');
  const guardStart = lines.findIndex((line) => /^\s*if \[ -d readmes \]/.test(line));
  const guardEnd = guardStart === -1
    ? -1
    : lines.findIndex((line, index) => index > guardStart && /^\s*fi\s*$/.test(line));
  const addReadmeLines = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^\s*git add\b/.test(line) && /\breadmes\b/.test(line));
  check(addReadmeLines.length > 0, 'workflow stages a readmes directory when one exists');
  check(
    guardStart !== -1 && guardEnd !== -1 && addReadmeLines.every(({ index }) => index > guardStart && index < guardEnd),
    'workflow never stages readmes unconditionally',
  );

  // Run the orphan-branch sequence for real, so a committed main tree cannot leak.
  const gitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fatiao-market-orphan-'));
  const run = (...args) => execFileSync('git', ['-C', gitDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  run('init', '-q', '-b', 'main');
  run('config', 'user.email', 'selfcheck@example.com');
  run('config', 'user.name', 'selfcheck');
  fs.writeFileSync(path.join(gitDir, 'README.md'), '# main readme\n');
  fs.writeFileSync(path.join(gitDir, 'leaked.txt'), 'main only\n');
  run('add', '-A');
  run('commit', '-qm', 'init');
  const worktree = path.join(gitDir, 'dist-wt');
  try {
    run('worktree', 'add', '--detach', worktree);
    execFileSync('git', ['-C', worktree, 'checkout', '--orphan', 'dist'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('git', ['-C', worktree, 'rm', '-rf', '--ignore-unmatch', '.'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const indexEntries = execFileSync('git', ['-C', worktree, 'ls-files'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .split('\n')
      .filter(Boolean);
    deepEqual(indexEntries, [], 'orphan dist index does not inherit main files');
    check(!fs.existsSync(path.join(worktree, 'leaked.txt')), 'orphan dist worktree does not inherit main files');
    fs.writeFileSync(path.join(worktree, 'tagged.json'), '{"version":1,"read":1,"items":[]}\n');
    fs.writeFileSync(path.join(worktree, 'report.json'), '{"partial":false}\n');
    execFileSync('git', ['-C', worktree, 'add', '-A', 'tagged.json', 'report.json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    check(fs.existsSync(path.join(worktree, 'readmes')) === false, 'empty catalog produces no readmes directory');
    const staged = execFileSync('git', ['-C', worktree, 'diff', '--cached', '--name-only'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      .split('\n')
      .filter(Boolean)
      .sort();
    deepEqual(staged, ['report.json', 'tagged.json'], 'dist stages only catalog files when readmes is absent');
  } finally {
    fs.rmSync(gitDir, { recursive: true, force: true });
  }
}

async function testI18nBrick(tmpRoot) {
  const world = makeCrawlWorld();
  const sha = '7'.repeat(40);
  const makeRepo = (name, stars, pushedAt) => ({
    full_name: `acme/${name}`,
    name,
    owner: { login: 'acme', avatar_url: 'https://avatars.example/acme.png' },
    html_url: `https://github.com/acme/${name}`,
    description: `${name} description`,
    stargazers_count: stars,
    pushed_at: pushedAt,
    default_branch: 'main',
    topics: ['fatiao-plugin'],
    archived: false,
    fork: false,
    created_at: '2024-01-01T00:00:00Z',
    matchedTopics: ['fatiao-plugin'],
  });
  world.repos = [
    makeRepo('plugin-locales', 20, '2024-05-01T00:00:00Z'),
    makeRepo('plugin-host-locales', 10, '2024-05-02T00:00:00Z'),
    makeRepo('plugin-i18n-missing', 5, '2024-05-03T00:00:00Z'),
  ];
  const setFile = (repo, file, content) => {
    world.commits[repo] = sha;
    world.files[`${repo}@${sha}/${file}`] = content;
  };
  const manifest = (id, bricks) => JSON.stringify({
    api: 2,
    id,
    name: id,
    description: `${id} description`,
    version: '1.0.0',
    bricks,
  });

  setFile('acme/plugin-locales', 'plugin.json', manifest('plugin-locales', ['i18n']));
  setFile('acme/plugin-locales', 'locales.json', JSON.stringify({ en: { hello: 'Hello' }, zh: { hello: '你好' } }));
  setFile('acme/plugin-locales', 'README.md', '# Plugin locales readme\n');

  setFile('acme/plugin-host-locales', 'plugin.json', manifest('plugin-host-locales', ['i18n']));
  setFile('acme/plugin-host-locales', 'hostLocales.json', JSON.stringify({ en: { hello: 'Hello' } }));
  setFile('acme/plugin-host-locales', 'README.md', '# Plugin host locales readme\n');

  setFile('acme/plugin-i18n-missing', 'plugin.json', manifest('plugin-i18n-missing', ['i18n']));
  setFile('acme/plugin-i18n-missing', 'README.md', '# Missing locales readme\n');

  const outDir = fs.mkdtempSync(path.join(tmpRoot, 'i18n-brick-'));
  world.resetStats();
  const result = await crawlTagged({
    outDir,
    fetch: world.fetch,
    blocked: world.blocked,
    wait: async () => {},
    now: () => Date.parse('2026-12-29T00:00:00.000Z'),
  });
  check(result.ok, 'i18n brick crawl ok');
  check(!result.partial, 'i18n brick crawl complete');
  equal(result.errors.length, 0, 'i18n brick crawl has no errors');
  const byId = new Map(result.items.map((item) => [item.id, item]));
  const localesItem = byId.get('github:acme/plugin-locales');
  check(byId.has('github:acme/plugin-locales'), 'plugin with locales.json is published');
  if (localesItem) {
    equal(localesItem.kind, 'plugin', 'locales plugin kind');
    deepEqual(localesItem.bricks, ['i18n'], 'locales plugin keeps i18n brick');
  }
  check(byId.has('github:acme/plugin-host-locales'), 'plugin with legacy hostLocales.json is published');
  check(!byId.has('github:acme/plugin-i18n-missing'), 'plugin without any i18n brick file is excluded');
  const missing = result.skipped.find((entry) => entry.repo === 'acme/plugin-i18n-missing');
  check(
    Boolean(missing) && missing.reason.includes('missing plugin brick files'),
    'missing i18n brick file recorded in skipped',
  );
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fatiao-market-selfcheck-'));
  try {
    testSchema();
    await testSearchTopics();
    await testCrawlTagged(tmpRoot);
    await testI18nBrick(tmpRoot);
    testDistWorkflow();
    testMutations();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  console.log(`PASS: ${assertions} assertions`);
}

main().catch((error) => {
  console.error(error?.stack ?? String(error));
  process.exitCode = 1;
});
