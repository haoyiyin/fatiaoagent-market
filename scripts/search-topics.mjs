import { isBlocked } from './schema.mjs';

export const TOPICS = ['fatiao-skill', 'fatiao-plugin', 'fatiao-bot'];
export const CAP = 1000;
export const PER_PAGE = 100;
export const LIMIT_WAIT = 65_000;

const GITHUB_EPOCH = Date.parse('2008-01-01T00:00:00.000Z');

export class Partial extends Error {
  constructor(message = 'Partial results') {
    super(message);
    this.name = 'Partial';
    this.partial = true;
  }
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

function getHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    const value = headers.get(name);
    return value === null || value === undefined ? null : String(value);
  }
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      const value = headers[key];
      return Array.isArray(value) ? value.join(',') : String(value);
    }
  }
  return null;
}

export function limitedUntil(responseOrHeaders, nowValue) {
  const headers = responseOrHeaders && responseOrHeaders.headers
    ? responseOrHeaders.headers
    : responseOrHeaders;
  let nowMs;
  if (typeof nowValue === 'function') nowMs = Number(nowValue());
  else if (typeof nowValue === 'number' && Number.isFinite(nowValue)) nowMs = nowValue;
  else if (nowValue instanceof Date) nowMs = nowValue.getTime();
  else nowMs = Date.now();
  if (!Number.isFinite(nowMs)) nowMs = Date.now();

  let until = 0;
  const retryAfter = getHeader(headers, 'retry-after');
  if (retryAfter !== null && retryAfter !== '') {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) {
      until = Math.max(until, nowMs + seconds * 1000);
    } else {
      const dateMs = Date.parse(retryAfter);
      if (Number.isFinite(dateMs)) until = Math.max(until, dateMs);
    }
  }

  const remaining = getHeader(headers, 'x-ratelimit-remaining');
  const reset = getHeader(headers, 'x-ratelimit-reset');
  if (remaining === '0' && reset !== null && reset !== '') {
    const resetSeconds = Number(reset);
    if (Number.isFinite(resetSeconds)) until = Math.max(until, resetSeconds * 1000);
  }
  return until;
}

function isoSeconds(value) {
  let ms;
  if (typeof value === 'number') ms = value;
  else if (value instanceof Date) ms = value.getTime();
  else ms = Date.parse(String(value));
  if (!Number.isFinite(ms)) return String(value);
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function createdIn(lo, hi) {
  if (hi === undefined) return `created:${isoSeconds(lo)}`;
  return `created:${isoSeconds(lo)}..${isoSeconds(hi)}`;
}

function toMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

export function splitAt(items, lo, hi) {
  const times = (Array.isArray(items) ? items : [])
    .map((item) => {
      if (typeof item === 'number') return item;
      if (typeof item === 'string') return toMs(item);
      return toMs(item?.created_at ?? item?.createdAt ?? item);
    })
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (!times.length) return null;

  let loMs = toMs(lo);
  let hiMs = toMs(hi);
  if (!Number.isFinite(loMs)) loMs = times[0];
  if (!Number.isFinite(hiMs)) hiMs = times[times.length - 1];
  if (hiMs < loMs) {
    const tmp = loMs;
    loMs = hiMs;
    hiMs = tmp;
  }
  const span = hiMs - loMs;
  if (span < 2000) return null;

  const median = times[Math.floor(times.length / 2)];
  const min = loMs + span / 4;
  const max = hiMs - span / 4;
  const clamped = Math.min(max, Math.max(min, median));
  const rounded = Math.round(clamped / 1000) * 1000;
  let mid = null;
  if (rounded > loMs && rounded < hiMs && rounded >= min && rounded <= max) {
    mid = rounded;
  } else {
    const candidates = [
      Math.floor(clamped / 1000) * 1000,
      Math.ceil(clamped / 1000) * 1000,
      Math.round(clamped),
    ];
    mid = candidates.find((value) => value > loMs && value < hiMs && value >= min && value <= max) ?? null;
  }
  if (mid === null && clamped > loMs && clamped < hiMs) mid = Math.round(clamped);
  if (mid === null || mid <= loMs || mid >= hiMs) return null;
  return mid;
}

export function keepUnnamed(currentItems = [], previousItems = [], options = {}) {
  let seen = null;
  let blocked = null;
  if (options instanceof Set) {
    seen = new Set([...options].map((repo) => String(repo).toLowerCase()));
  } else if (Array.isArray(options)) {
    seen = new Set(options.map((repo) => String(repo).toLowerCase()));
  } else if (options && typeof options === 'object') {
    const repos = options.repos ?? options.seenRepos ?? options.searchedRepos;
    if (repos) {
      seen = new Set(
        [...repos].map((entry) => {
          if (typeof entry === 'string') return entry.toLowerCase();
          return String(entry?.repo ?? entry?.full_name ?? '').toLowerCase();
        }),
      );
    }
    blocked = options.blocked ?? null;
  }
  if (!seen) {
    seen = new Set(
      currentItems
        .map((item) => String(item?.repo ?? '').toLowerCase())
        .filter(Boolean),
    );
  }

  const result = [];
  const ids = new Set();
  for (const item of currentItems) {
    if (!item) continue;
    result.push(item);
    if (item.id) ids.add(item.id);
  }
  for (const oldItem of previousItems) {
    if (!oldItem) continue;
    const repoLower = String(oldItem.repo ?? '').toLowerCase();
    if (!repoLower || seen.has(repoLower)) continue;
    if (blocked && isBlocked(oldItem.repo, oldItem.id ?? '', blocked)) continue;
    if (oldItem.id && ids.has(oldItem.id)) continue;
    result.push(oldItem);
    if (oldItem.id) ids.add(oldItem.id);
  }
  return result;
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

export async function searchTopic(topic, opts = {}) {
  const fetchFn = opts.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') throw new Error('fetch is required');
  const apiFn = typeof opts.api === 'function'
    ? opts.api
    : (path) => `${String(opts.api ?? 'https://api.github.com').replace(/\/+$/, '')}${path}`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'fatiaoagent-market',
    ...normalizeHeaders(opts.headers),
  };
  const waitFn = opts.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const nowFn = () => {
    if (typeof opts.now === 'function') return Number(opts.now());
    if (typeof opts.now === 'number' && Number.isFinite(opts.now)) return opts.now;
    return Date.now();
  };
  const atOnce = Number.isInteger(opts.atOnce) && opts.atOnce > 0 ? opts.atOnce : 3;
  const limitWait = Number.isFinite(opts.limitWait) ? opts.limitWait : LIMIT_WAIT;

  let partial = false;
  let successfulRequests = 0;
  let queryBudget = 160;

  async function requestPage(query, page) {
    const path = `/search/repositories?q=${encodeURIComponent(query)}&per_page=${PER_PAGE}&page=${page}`;
    const url = apiFn(path);
    let retries5xx = 0;
    let rateRetries = 0;
    while (true) {
      let res;
      try {
        res = await fetchFn(url, { headers });
      } catch (error) {
        throw error;
      }
      const status = typeof res?.status === 'number' ? res.status : (res?.ok ? 200 : 0);
      const ok = res?.ok !== undefined ? Boolean(res.ok) : (status >= 200 && status < 300);

      if (status >= 500 && retries5xx < 2) {
        retries5xx += 1;
        await waitFn(250 * retries5xx);
        continue;
      }

      if (status === 429 || status === 403) {
        const until = limitedUntil(res, nowFn());
        const delay = until > 0 ? Math.max(0, until - nowFn()) : 0;
        if (rateRetries < 4 && until > 0 && delay <= limitWait) {
          rateRetries += 1;
          await waitFn(delay);
          continue;
        }
        if (rateRetries < 4 && status === 429 && until === 0) {
          rateRetries += 1;
          await waitFn(1000);
          continue;
        }
        throw new Partial(`GitHub search rate limited (HTTP ${status})`);
      }

      if (!ok) throw new Error(`GitHub search HTTP ${status}`);

      const remaining = getHeader(res?.headers, 'x-ratelimit-remaining');
      if (remaining === '0') {
        const until = limitedUntil(res, nowFn());
        const waitMs = until > 0 ? until - nowFn() : 0;
        if (waitMs > 0) {
          if (waitMs <= limitWait) await waitFn(waitMs);
        }
      }

      try {
        if (typeof res.json === 'function') return await res.json();
        if (typeof res.text === 'function') return JSON.parse(await res.text());
      } catch {
        throw new Error('GitHub search returned invalid JSON');
      }
      throw new Error('GitHub search returned an unreadable response');
    }
  }

  function queryFor(state) {
    let q = `topic:${topic} archived:false fork:false`;
    if (state.stars !== null) q += ` stars:${state.stars}`;
    if (state.created) q += ` ${createdIn(state.created.lo, state.created.hi)}`;
    return q;
  }

  async function runQuery(state, depth = 0) {
    if (queryBudget <= 0) {
      partial = true;
      return [];
    }
    queryBudget -= 1;
    const query = queryFor(state);
    let first;
    try {
      first = await requestPage(query, 1);
      successfulRequests += 1;
    } catch {
      partial = true;
      return [];
    }
    const firstItems = Array.isArray(first?.items) ? first.items : [];
    const parsedTotal = Number(first?.total_count);
    const total = Number.isFinite(parsedTotal) ? parsedTotal : firstItems.length;

    async function collectPages(limit) {
      const items = [...firstItems];
      let page = 2;
      let last = firstItems;
      const maxPages = Math.ceil(limit / PER_PAGE);
      while (items.length < limit && last.length === PER_PAGE && page <= maxPages) {
        let data;
        try {
          data = await requestPage(query, page);
          successfulRequests += 1;
        } catch {
          partial = true;
          break;
        }
        const pageItems = Array.isArray(data?.items) ? data.items : [];
        if (!pageItems.length) break;
        items.push(...pageItems);
        last = pageItems;
        page += 1;
      }
      return items;
    }

    if (total >= CAP && depth < 60) {
      if (state.stars === null) {
        const children = await mapPool(
          [{ ...state, stars: '>0' }, { ...state, stars: '0' }],
          (child) => runQuery(child, depth + 1),
          atOnce,
        );
        return children.flat();
      }

      let bounds = state.created;
      if (!bounds) {
        const samples = firstItems
          .map((item) => Date.parse(item?.created_at))
          .filter((value) => Number.isFinite(value));
        const minSample = samples.length ? Math.min(...samples) : GITHUB_EPOCH;
        const maxSample = samples.length ? Math.max(...samples) : nowFn();
        bounds = {
          lo: Math.min(GITHUB_EPOCH, minSample),
          hi: Math.max(nowFn(), maxSample),
        };
      }
      if (Number.isFinite(bounds.lo) && Number.isFinite(bounds.hi) && bounds.hi - bounds.lo >= 2000) {
        const mid = splitAt(firstItems, bounds.lo, bounds.hi);
        if (mid !== null && mid > bounds.lo && mid < bounds.hi) {
          const children = await mapPool(
            [
              { ...state, created: { lo: bounds.lo, hi: mid } },
              { ...state, created: { lo: mid, hi: bounds.hi } },
            ],
            (child) => runQuery(child, depth + 1),
            atOnce,
          );
          return children.flat();
        }
      }
      partial = true;
      return collectPages(CAP);
    }

    if (total >= CAP) {
      partial = true;
      return collectPages(CAP);
    }

    return collectPages(total);
  }

  const rawItems = await runQuery({ stars: null, created: null }, 0);
  if (successfulRequests === 0) partial = true;

  const merged = new Map();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const key = String(item.full_name ?? item.id ?? item.html_url ?? '').toLowerCase();
    if (!key) continue;
    if (!merged.has(key)) {
      merged.set(key, { ...item, matchedTopics: [topic] });
    } else {
      const existing = merged.get(key);
      existing.matchedTopics = [...new Set([...(existing.matchedTopics ?? []), topic])];
    }
  }
  const items = [...merged.values()].sort((a, b) => {
    const starsDiff = (Number(b.stargazers_count) || 0) - (Number(a.stargazers_count) || 0);
    if (starsDiff !== 0) return starsDiff;
    return String(a.full_name ?? '').localeCompare(String(b.full_name ?? ''));
  });
  return { items, partial };
}

export async function searchAllTopics(opts = {}) {
  const atOnce = Number.isInteger(opts.atOnce) && opts.atOnce > 0 ? opts.atOnce : 3;
  const results = await mapPool(TOPICS, (topic) => searchTopic(topic, opts), atOnce);
  const merged = new Map();
  let partial = false;
  for (const result of results) {
    if (!result) {
      partial = true;
      continue;
    }
    if (result.partial) partial = true;
    for (const item of result.items ?? []) {
      if (!item || typeof item !== 'object') continue;
      const key = String(item.full_name ?? item.id ?? item.html_url ?? '').toLowerCase();
      if (!key) continue;
      const topics = Array.isArray(item.matchedTopics) ? item.matchedTopics : [];
      if (!merged.has(key)) {
        merged.set(key, { ...item, matchedTopics: [...new Set(topics)] });
      } else {
        const existing = merged.get(key);
        existing.matchedTopics = [...new Set([...(existing.matchedTopics ?? []), ...topics])];
      }
    }
  }
  const items = [...merged.values()].sort((a, b) => {
    const starsDiff = (Number(b.stargazers_count) || 0) - (Number(a.stargazers_count) || 0);
    if (starsDiff !== 0) return starsDiff;
    return String(a.full_name ?? '').localeCompare(String(b.full_name ?? ''));
  });
  return { items, partial };
}
