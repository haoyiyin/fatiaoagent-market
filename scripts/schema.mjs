export const MARKET_SCHEMA_VERSION = 1;

export const VALID_KINDS = ['skill', 'plugin', 'bot'];

export const VALID_PLATFORMS = [
  'any',
  'darwin-arm64',
  'darwin-x64',
  'win32-x64',
  'win32-arm64',
  'linux-x64',
  'linux-arm64',
];

export const TOPIC_TO_KIND = {
  'fatiao-skill': 'skill',
  'fatiao-plugin': 'plugin',
  'fatiao-bot': 'bot',
};

export const SAFE_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SAFE_BOT_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const SHA256_HEX = /^[0-9a-f]{64}$/;
export const MAX_ICON_URL_LEN = 512;
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

const PLUGIN_KEYS = new Set([
  'id',
  'name',
  'description',
  'nameEn',
  'descriptionEn',
  'version',
  'api',
  'bricks',
  'panes',
  'permissions',
  'inject',
  'purge',
  'capabilities',
  'pins',
  'backend',
]);

const PLUGIN_BRICKS = ['provider', 'tools', 'ui', 'i18n'];
const PLUGIN_PERMISSIONS = ['net.https', 'events.subscribe', 'ui.pane'];

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidIso(value) {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return false;
  }
  return Number.isFinite(Date.parse(value));
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isSafeRelPath(p) {
  if (typeof p !== 'string') return null;
  if (!p || p.length > 200) return null;
  if (p.startsWith('/') || p.includes('\\') || p.includes('\0')) return null;
  if (/[\x00-\x1f\x7f]/.test(p)) return null;
  const parts = p.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return null;
    if (!/^[A-Za-z0-9._@+-]+$/.test(part)) return null;
  }
  return parts.join('/');
}

export function isSafeHttpsUrl(u, maxLen = 2048) {
  if (typeof u !== 'string' || !u || u.length > maxLen) return false;
  if (/[\x00-\x1f\x7f]/.test(u)) return false;
  if (!u.startsWith('https://')) return false;
  if (/[\s\u2028\u2029]/.test(u)) return false;
  try {
    const parsed = new URL(u);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname) return false;
    return true;
  } catch {
    return false;
  }
}

export function validateIconUrl(u) {
  if (typeof u !== 'string') return '';
  const trimmed = u.trim();
  if (!trimmed) return '';
  if (/^data:/i.test(trimmed)) return '';
  if (!isSafeHttpsUrl(trimmed, MAX_ICON_URL_LEN)) return '';
  return trimmed;
}

function parseScalar(raw) {
  const value = raw.trim();
  if (value === '') return '';
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      return JSON.parse(value);
    } catch {
      return value.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    return value.slice(1, -1).replace(/''/g, "'");
  }
  return value;
}

export function parseSkillFrontmatter(markdown) {
  if (typeof markdown !== 'string') {
    return { ok: false, error: 'markdown must be a string' };
  }
  const text = markdown.replace(/^\uFEFF/, '');
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { ok: false, error: 'missing YAML frontmatter' };

  const lines = match[1].split(/\r?\n/);
  const data = {};

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const keyMatch = /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/.exec(line);
    if (!keyMatch) {
      return { ok: false, error: `invalid frontmatter line: ${line.trim()}` };
    }
    const key = keyMatch[1];
    const rawValue = (keyMatch[2] ?? '').trim();

    if (/^[>|][+-]?$/.test(rawValue)) {
      const style = rawValue[0];
      const chomp = rawValue[1] ?? '';
      const blockLines = [];
      let baseIndent = null;
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next.trim() === '') {
          blockLines.push('');
          i += 1;
          continue;
        }
        const indent = (/^[ \t]*/.exec(next) ?? [''])[0].length;
        if (indent === 0) break;
        if (baseIndent === null) baseIndent = indent;
        blockLines.push(next.slice(Math.min(indent, baseIndent)));
        i += 1;
      }
      while (blockLines.length && blockLines[blockLines.length - 1] === '') {
        blockLines.pop();
      }
      let value;
      if (style === '>') {
        let out = '';
        for (let j = 0; j < blockLines.length; j += 1) {
          const current = blockLines[j];
          if (j === 0) {
            out = current;
          } else if (current === '' || blockLines[j - 1] === '') {
            if (current === '') out += '\n';
            else out += (out.endsWith('\n') ? '' : '\n') + current;
          } else {
            out += ` ${current}`;
          }
        }
        value = out;
      } else {
        value = blockLines.join('\n');
      }
      if (chomp === '+') value += '\n';
      else value = value.replace(/\n+$/, '');
      data[key] = value;
      continue;
    }

    if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
      const inner = rawValue.slice(1, -1).trim();
      if (!inner) {
        data[key] = [];
      } else {
        data[key] = inner.split(',').map((part) => parseScalar(part));
      }
      continue;
    }

    data[key] = parseScalar(rawValue);
  }

  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) return { ok: false, error: 'frontmatter name is required' };
  if (!SAFE_SLUG.test(name)) return { ok: false, error: 'frontmatter name must match SAFE_SLUG' };

  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!description) return { ok: false, error: 'frontmatter description is required' };

  const result = { ok: true, name, description };
  if (typeof data.nameZh === 'string' && data.nameZh.trim()) result.nameZh = data.nameZh.trim();
  if (typeof data.descriptionZh === 'string' && data.descriptionZh.trim()) {
    result.descriptionZh = data.descriptionZh.trim();
  }
  if (typeof data.version === 'string' && data.version.trim()) result.version = data.version.trim();
  if (typeof data.license === 'string' && data.license.trim()) result.license = data.license.trim();
  if (Array.isArray(data.tags)) {
    result.tags = data.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean);
  }
  return result;
}

export function validatePluginManifest(obj) {
  if (!isPlainObject(obj)) return { ok: false, error: 'plugin manifest must be a JSON object' };
  for (const key of Object.keys(obj)) {
    if (!PLUGIN_KEYS.has(key)) return { ok: false, error: `unknown plugin.json key: ${key}` };
  }
  if (obj.api !== 2) return { ok: false, error: 'plugin.json api must be 2' };
  if (typeof obj.id !== 'string' || !SAFE_SLUG.test(obj.id)) {
    return { ok: false, error: 'plugin.json id must match SAFE_SLUG' };
  }
  if (!isNonEmptyString(obj.name) || obj.name.length > 80) {
    return { ok: false, error: 'plugin.json name must be non-empty and <= 80 chars' };
  }
  if (obj.description !== undefined && (typeof obj.description !== 'string' || obj.description.length > 400)) {
    return { ok: false, error: 'plugin.json description must be a string <= 400 chars' };
  }
  if (obj.nameEn !== undefined && (!isNonEmptyString(obj.nameEn) || obj.nameEn.length > 80)) {
    return { ok: false, error: 'plugin.json nameEn must be non-empty and <= 80 chars' };
  }
  if (obj.descriptionEn !== undefined && (typeof obj.descriptionEn !== 'string' || obj.descriptionEn.length > 400)) {
    return { ok: false, error: 'plugin.json descriptionEn must be a string <= 400 chars' };
  }
  if (typeof obj.version !== 'string' || !SEMVER.test(obj.version)) {
    return { ok: false, error: 'plugin.json version must be semver' };
  }
  if (obj.bricks !== undefined) {
    if (!Array.isArray(obj.bricks) || obj.bricks.length > 4) {
      return { ok: false, error: 'plugin.json bricks must be an array <= 4' };
    }
    if (new Set(obj.bricks).size !== obj.bricks.length) {
      return { ok: false, error: 'plugin.json bricks must not contain duplicates' };
    }
    if (!obj.bricks.every((brick) => PLUGIN_BRICKS.includes(brick))) {
      return { ok: false, error: 'plugin.json bricks contains an unknown brick' };
    }
  }
  if (obj.permissions !== undefined) {
    if (!Array.isArray(obj.permissions) || obj.permissions.length > 8) {
      return { ok: false, error: 'plugin.json permissions must be an array <= 8' };
    }
    if (new Set(obj.permissions).size !== obj.permissions.length) {
      return { ok: false, error: 'plugin.json permissions must not contain duplicates' };
    }
    if (!obj.permissions.every((permission) => PLUGIN_PERMISSIONS.includes(permission))) {
      return { ok: false, error: 'plugin.json permissions contains an unknown permission' };
    }
  }
  if (obj.capabilities !== undefined && !isPlainObject(obj.capabilities)) {
    return { ok: false, error: 'plugin.json capabilities must be a plain object' };
  }
  return { ok: true, manifest: obj };
}

export function validateBotManifest(obj) {
  if (!isPlainObject(obj)) return { ok: false, error: 'bot.json must be a JSON object' };
  if (obj.version !== 1) return { ok: false, error: 'bot.json version must be 1' };
  if (!isNonEmptyString(obj.name) || obj.name.length > 64) {
    return { ok: false, error: 'bot.json name must be non-empty and <= 64 chars' };
  }
  if (obj.description !== undefined && (typeof obj.description !== 'string' || obj.description.length > 8000)) {
    return { ok: false, error: 'bot.json description must be a string <= 8000 chars' };
  }
  if (obj.soul !== undefined && (typeof obj.soul !== 'string' || obj.soul.length > 65536)) {
    return { ok: false, error: 'bot.json soul must be a string <= 65536 chars' };
  }
  if (obj.avatar !== undefined) {
    if (typeof obj.avatar !== 'string') return { ok: false, error: 'bot.json avatar must be a string' };
    const avatar = obj.avatar;
    if (/^file:/i.test(avatar)) return { ok: false, error: 'bot.json avatar must not use file:' };
    if (avatar.includes('..')) return { ok: false, error: 'bot.json avatar must not contain ..' };
    if (avatar.startsWith('/')) return { ok: false, error: 'bot.json avatar must not be an absolute path' };
    if (/^[A-Za-z]:[\\/]/.test(avatar)) return { ok: false, error: 'bot.json avatar must not be a Windows path' };
    if (/^data:/i.test(avatar) && avatar.length > 16 * 1024) {
      return { ok: false, error: 'bot.json avatar data URI is too large' };
    }
  }
  if (!Array.isArray(obj.enabledSkills)) {
    return { ok: false, error: 'bot.json enabledSkills must be an array' };
  }
  if (!obj.enabledSkills.every((skill) => typeof skill === 'string' && SAFE_SLUG.test(skill))) {
    return { ok: false, error: 'bot.json enabledSkills must contain SAFE_SLUG strings' };
  }
  if (!Array.isArray(obj.enabledPlugins)) {
    return { ok: false, error: 'bot.json enabledPlugins must be an array' };
  }
  if (!obj.enabledPlugins.every((plugin) => typeof plugin === 'string' && SAFE_SLUG.test(plugin))) {
    return { ok: false, error: 'bot.json enabledPlugins must contain SAFE_SLUG strings' };
  }
  return { ok: true, manifest: obj };
}

export function validateMultiPackageFile(obj) {
  if (!isPlainObject(obj)) return { ok: false, error: 'fatiao-market.json must be a JSON object' };
  if (obj.version !== 1) return { ok: false, error: 'fatiao-market.json version must be 1' };
  if (!Array.isArray(obj.items) || obj.items.length < 1 || obj.items.length > 64) {
    return { ok: false, error: 'fatiao-market.json items must be an array of 1..64 entries' };
  }
  const seen = new Set();
  const items = [];
  for (const entry of obj.items) {
    if (!isPlainObject(entry)) return { ok: false, error: 'fatiao-market.json item must be an object' };
    if (!VALID_KINDS.includes(entry.kind)) {
      return { ok: false, error: `fatiao-market.json item has invalid kind: ${String(entry.kind)}` };
    }
    const normalizedPath = isSafeRelPath(entry.path);
    if (!normalizedPath) {
      return { ok: false, error: `fatiao-market.json item has unsafe path: ${String(entry.path)}` };
    }
    const key = `${entry.kind}:${normalizedPath}`;
    if (seen.has(key)) return { ok: false, error: `fatiao-market.json has duplicate item: ${key}` };
    seen.add(key);
    items.push({ kind: entry.kind, path: normalizedPath });
  }
  return { ok: true, items };
}

export function validateArtifact(art, { requireSha256 = false, requireSize = false } = {}) {
  if (!isPlainObject(art)) return { ok: false, error: 'artifact must be an object' };
  if (!isSafeHttpsUrl(art.url)) return { ok: false, error: 'artifact url must be a safe https URL' };
  if (art.format !== 'tar.gz' && art.format !== 'zip') {
    return { ok: false, error: 'artifact format must be tar.gz or zip' };
  }
  if (requireSha256 && art.sha256 === undefined) {
    return { ok: false, error: 'artifact sha256 is required' };
  }
  if (art.sha256 !== undefined && (typeof art.sha256 !== 'string' || !SHA256_HEX.test(art.sha256))) {
    return { ok: false, error: 'artifact sha256 must be 64 lowercase hex chars' };
  }
  if (requireSize && art.size === undefined) {
    return { ok: false, error: 'artifact size is required' };
  }
  if (art.size !== undefined) {
    if (!Number.isInteger(art.size) || art.size <= 0 || art.size > MAX_ARCHIVE_BYTES) {
      return { ok: false, error: 'artifact size must be a positive integer <= 2 GiB' };
    }
  }
  if (art.stripTopDir !== undefined && typeof art.stripTopDir !== 'boolean') {
    return { ok: false, error: 'artifact stripTopDir must be a boolean' };
  }
  return { ok: true, artifact: art };
}

export function validateOfficialCatalog(doc) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['official catalog must be an object'] };
  if (doc.version !== MARKET_SCHEMA_VERSION) errors.push('official.json version must be 1');
  if (!isValidIso(doc.generated)) errors.push('official.json generated must be a valid ISO timestamp');
  if (!Array.isArray(doc.items)) {
    errors.push('official.json items must be an array');
    return { ok: false, errors };
  }
  const seenIds = new Set();
  doc.items.forEach((item, index) => {
    const prefix = `official.json items[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (!isNonEmptyString(item.id)) errors.push(`${prefix}.id must be a non-empty string`);
    else if (seenIds.has(item.id)) errors.push(`${prefix}.id is duplicated: ${item.id}`);
    else seenIds.add(item.id);

    if (!VALID_KINDS.includes(item.kind)) errors.push(`${prefix}.kind is invalid`);
    const slugRe = item.kind === 'bot' ? SAFE_BOT_SLUG : SAFE_SLUG;
    if (typeof item.slug !== 'string' || !slugRe.test(item.slug)) errors.push(`${prefix}.slug is invalid`);
    if (!isNonEmptyString(item.name)) errors.push(`${prefix}.name must be non-empty`);
    if (!isNonEmptyString(item.version)) errors.push(`${prefix}.version must be non-empty`);

    if (!isPlainObject(item.artifacts)) {
      errors.push(`${prefix}.artifacts must be an object`);
    } else {
      const keys = Object.keys(item.artifacts);
      if (!keys.some((key) => VALID_PLATFORMS.includes(key))) {
        errors.push(`${prefix}.artifacts must have at least one valid platform key`);
      }
      for (const key of keys) {
        if (!VALID_PLATFORMS.includes(key)) {
          errors.push(`${prefix}.artifacts has invalid platform: ${key}`);
          continue;
        }
        const result = validateArtifact(item.artifacts[key], { requireSha256: true, requireSize: true });
        if (!result.ok) errors.push(`${prefix}.artifacts.${key}: ${result.error}`);
      }
    }

    if (item.icon !== undefined) {
      if (typeof item.icon !== 'string') errors.push(`${prefix}.icon must be a string`);
      else if (/^\s*data:/i.test(item.icon)) errors.push(`${prefix}.icon must not be a data: URI`);
      else if (item.icon && !validateIconUrl(item.icon)) errors.push(`${prefix}.icon must be a safe https URL`);
    }

    if (item.platforms !== undefined) {
      if (!Array.isArray(item.platforms)) {
        errors.push(`${prefix}.platforms must be an array`);
      } else {
        if (new Set(item.platforms).size !== item.platforms.length) {
          errors.push(`${prefix}.platforms must not contain duplicates`);
        }
        if (!item.platforms.every((platform) => VALID_PLATFORMS.includes(platform))) {
          errors.push(`${prefix}.platforms contains an invalid platform`);
        }
      }
    }

    if (item.steamItemId !== undefined) {
      if (typeof item.steamItemId !== 'string' || !/^\d+$/.test(item.steamItemId)) {
        errors.push(`${prefix}.steamItemId must be a numeric string`);
      }
    }
  });
  return { ok: errors.length === 0, errors };
}

export function validateTaggedCatalog(doc) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['tagged catalog must be an object'] };
  if (doc.version !== MARKET_SCHEMA_VERSION) errors.push('tagged.json version must be 1');
  if (!Number.isInteger(doc.read) || doc.read < 1) errors.push('tagged.json read must be an integer >= 1');
  if (!isValidIso(doc.generated)) errors.push('tagged.json generated must be a valid ISO timestamp');
  if (!Array.isArray(doc.items)) {
    errors.push('tagged.json items must be an array');
    return { ok: false, errors };
  }
  const seenIds = new Set();
  doc.items.forEach((item, index) => {
    const prefix = `tagged.json items[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (!isNonEmptyString(item.id)) errors.push(`${prefix}.id must be a non-empty string`);
    else if (seenIds.has(item.id)) errors.push(`${prefix}.id is duplicated: ${item.id}`);
    else seenIds.add(item.id);

    if (!VALID_KINDS.includes(item.kind)) errors.push(`${prefix}.kind is invalid`);
    const slugRe = item.kind === 'bot' ? SAFE_BOT_SLUG : SAFE_SLUG;
    if (typeof item.slug !== 'string' || !slugRe.test(item.slug)) errors.push(`${prefix}.slug is invalid`);
    if (typeof item.repo !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(item.repo)) {
      errors.push(`${prefix}.repo must match owner/name`);
    }
    if (!isSafeHttpsUrl(item.url)) errors.push(`${prefix}.url must be a safe https URL`);
    if (!isNonEmptyString(item.owner)) errors.push(`${prefix}.owner must be non-empty`);
    if (!Number.isInteger(item.stars) || item.stars < 0) errors.push(`${prefix}.stars must be a non-negative integer`);
    if (typeof item.commitSha !== 'string' || !/^[0-9a-fA-F]{7,64}$/.test(item.commitSha)) {
      errors.push(`${prefix}.commitSha must be 7..64 hex chars`);
    }

    if (!isPlainObject(item.artifacts)) {
      errors.push(`${prefix}.artifacts must be an object`);
    } else {
      const keys = Object.keys(item.artifacts);
      if (keys.length === 0) errors.push(`${prefix}.artifacts must not be empty`);
      for (const key of keys) {
        if (!VALID_PLATFORMS.includes(key)) {
          errors.push(`${prefix}.artifacts has invalid platform: ${key}`);
          continue;
        }
        const result = validateArtifact(item.artifacts[key]);
        if (!result.ok) errors.push(`${prefix}.artifacts.${key}: ${result.error}`);
      }
    }

    if (item.icon !== undefined) {
      if (typeof item.icon !== 'string') errors.push(`${prefix}.icon must be a string`);
      else if (/^\s*data:/i.test(item.icon)) errors.push(`${prefix}.icon must not be a data: URI`);
      else if (item.icon && !validateIconUrl(item.icon)) errors.push(`${prefix}.icon must be a safe https URL`);
    }
  });
  return { ok: errors.length === 0, errors };
}

export function validateBlockedList(doc) {
  const errors = [];
  if (!isPlainObject(doc)) return { ok: false, errors: ['blocked list must be an object'] };
  if (doc.version !== MARKET_SCHEMA_VERSION) errors.push('blocked.json version must be 1');
  if (!isValidIso(doc.updated)) errors.push('blocked.json updated must be a valid ISO timestamp');
  if (!Array.isArray(doc.rules)) {
    errors.push('blocked.json rules must be an array');
    return { ok: false, errors };
  }
  doc.rules.forEach((rule, index) => {
    const prefix = `blocked.json rules[${index}]`;
    if (!isPlainObject(rule)) {
      errors.push(`${prefix} must be an object`);
      return;
    }
    if (!['repo', 'owner', 'id'].includes(rule.type)) errors.push(`${prefix}.type is invalid`);
    if (!isNonEmptyString(rule.value)) errors.push(`${prefix}.value must be a non-empty string`);
    if (rule.reason !== undefined && typeof rule.reason !== 'string') {
      errors.push(`${prefix}.reason must be a string`);
    }
    if (rule.addedAt !== undefined && typeof rule.addedAt !== 'string') {
      errors.push(`${prefix}.addedAt must be a string`);
    }
  });
  return { ok: errors.length === 0, errors };
}

export function isBlocked(repo, id, blockedDoc) {
  if (!blockedDoc || !Array.isArray(blockedDoc.rules)) return false;
  const repoLower = typeof repo === 'string' ? repo.toLowerCase() : '';
  const ownerLower = repoLower.includes('/') ? repoLower.split('/')[0] : '';
  for (const rule of blockedDoc.rules) {
    if (!rule || typeof rule.value !== 'string') continue;
    if (rule.type === 'repo' && repoLower && rule.value.toLowerCase() === repoLower) return true;
    if (rule.type === 'owner' && ownerLower && rule.value.toLowerCase() === ownerLower) return true;
    if (rule.type === 'id' && id && rule.value === id) return true;
  }
  return false;
}
