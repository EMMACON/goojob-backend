const axios = require("axios");
const { normalizeJob } = require("./normalize");
const {
  parseSearchQuery,
  buildJobQuery,
  rankJobs,
  prepareRecentJobs,
  paginate,
  isFresh,
  POOL_LIMIT,
  MAX_JOB_AGE_DAYS,
} = require("./search");

// ─────────────────────────────────────────────────────────────
// Direct Supabase REST API client (no @supabase/supabase-js)
// Plain HTTPS requests to Supabase's REST endpoint.
// ─────────────────────────────────────────────────────────────

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const REST = `${SUPABASE_URL}/rest/v1`;

const headers = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  "Content-Type": "application/json",
};

// Crawlers write in many small batches. Let these caches expire on their own
// instead of clearing them on every write, which sent repeated reads to Supabase.
const searchCache = new Map();
const SEARCH_CACHE_TTL = 10 * 60 * 1000;
const countCache = { at: 0, value: null };
const COUNT_CACHE_TTL = 5 * 60 * 1000;
const recentCache = { at: 0, value: null };
const RECENT_CACHE_TTL = 10 * 60 * 1000;
const pendingReads = new Map();
let listGeneration = 0;

function sharedRead(key, load) {
  if (pendingReads.has(key)) return pendingReads.get(key);
  const pending = Promise.resolve()
    .then(load)
    .finally(() => {
      if (pendingReads.get(key) === pending) pendingReads.delete(key);
    });
  pendingReads.set(key, pending);
  return pending;
}

function clearListCaches() {
  listGeneration += 1;
  searchCache.clear();
  recentCache.value = null;
  countCache.value = null;
  pendingReads.clear();
}

function cacheGet(map, key, ttl) {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(map, key, value, max = 80) {
  if (map.size >= max) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
  map.set(key, { at: Date.now(), value });
}

// ─── Reject links that point at APIs / raw data instead of a real
// job page. Users must always land on a human-readable posting.
function isUserFacingUrl(url) {
  const u = String(url || "").toLowerCase();
  if (!/^https?:\/\//.test(u)) return false;
  if (/\/api\//.test(u)) return false;
  if (/api\.[a-z0-9-]+\./.test(u)) return false;
  if (/\.json(\?|$)/.test(u)) return false;
  if (/\/v\d+\//.test(u) && /api/.test(u)) return false;
  if (/output=csv|format=json/.test(u)) return false;
  return true;
}

async function fetchCandidateJobs(params) {
  const url = `${REST}/jobs?${params.toString()}`;
  try {
    const res = await axios.get(url, { headers, timeout: 8000 });
    const data = Array.isArray(res.data) ? res.data : [];
    return { data, truncated: data.length >= POOL_LIMIT };
  } catch (err) {
    // A rejected filter should not take the search down. Fall back to the
    // first title term, which is the same shape this API has always used.
    if (err.response?.status === 400) {
      const blob = `${params.get("or") || ""} ${params.get("and") || ""}`;
      const title = blob.match(/title\.ilike\.\*([^*]+)\*/);
      if (title) {
        console.error("[search] filter rejected, using a simpler title match");
        const fallback = new URLSearchParams();
        fallback.set("select", params.get("select") || "*");
        fallback.set("order", "posted_at.desc");
        fallback.set("limit", String(POOL_LIMIT));
        fallback.set("or", `(title.ilike.*${title[1]}*,company.ilike.*${title[1]}*)`);
        if (params.get("location")) fallback.set("location", params.get("location"));
        if (params.get("remote")) fallback.set("remote", params.get("remote"));
        const res = await axios.get(`${REST}/jobs?${fallback.toString()}`, { headers, timeout: 8000 });
        const data = Array.isArray(res.data) ? res.data : [];
        return { data, truncated: data.length >= POOL_LIMIT };
      }
    }
    throw err;
  }
}

async function searchJobs({ query = "", location = "", type = "", remote, page = 1, limit = 20 } = {}) {
  const parsed = parseSearchQuery({ query, location, type, remote });
  const cacheKey = JSON.stringify({
    k: parsed.keywords,
    l: parsed.location,
    r: parsed.remote ?? null,
    t: parsed.type || "",
    h: parsed.hybrid,
  });

  let cached = cacheGet(searchCache, cacheKey, SEARCH_CACHE_TTL);
  if (!cached) {
    const generation = listGeneration;
    cached = await sharedRead(`search:${cacheKey}`, async () => {
      const params = buildJobQuery(parsed);
      const { data, truncated } = await fetchCandidateJobs(params);
      const fresh = data.filter((job) => isFresh(job));
      const ranked = rankJobs(fresh, parsed);
      const value = { jobs: ranked.jobs, parsed: ranked.parsed, truncated };
      if (generation === listGeneration) cacheSet(searchCache, cacheKey, value);
      return value;
    });
  }

  cached = { ...cached, jobs: cached.jobs.filter((job) => isFresh(job)) };
  const pageResult = paginate(cached.jobs, page, limit);
  return {
    ...pageResult,
    parsed: cached.parsed,
    truncated: cached.truncated,
  };
}

const JOB_COLUMNS = [
  "external_id", "title", "company", "location", "remote", "type", "description",
  "apply_url", "company_logo", "logo_color", "featured", "source", "posted_at",
];

function toRow(job) {
  const row = {};
  for (const key of JOB_COLUMNS) {
    if (job[key] !== undefined && job[key] !== null) row[key] = job[key];
  }
  if (!row.location) row.location = "";
  if (row.remote !== true) row.remote = false;
  if (process.env.JOBS_HAS_LAST_SEEN === "true") {
    row.last_seen_at = new Date().toISOString();
  }
  return row;
}

async function upsertJobs(jobs, { immediate = false } = {}) {
  if (!jobs || jobs.length === 0) return [];
  jobs = jobs
    .map((job) => normalizeJob(job))
    .map((job) => toRow(job))
    .filter((job) => isUserFacingUrl(job.apply_url) && job.external_id && job.title);
  if (jobs.length === 0) return [];
  const res = await axios.post(
    `${REST}/jobs?on_conflict=external_id${immediate ? "&select=id,title,company,location,remote,type,apply_url,posted_at" : ""}`,
    jobs,
    {
      headers: {
        ...headers,
        Prefer: immediate ? "resolution=merge-duplicates,return=representation" : "resolution=merge-duplicates,return=minimal",
      },
      timeout: 15000,
    }
  );
  if (immediate) {
    clearListCaches();
    jobByIdCache.clear();
    const added = (Array.isArray(res.data) ? res.data : [])
      .filter((job) => job.id && job.title && isUserFacingUrl(job.apply_url) && isFresh(job))
      .map((job) => normalizeJob(job));
    updateSeoIndex((rows) => {
      const ids = new Set(added.map((job) => String(job.id).toLowerCase()));
      return [...added, ...rows.filter((job) => !ids.has(String(job.id).toLowerCase()))]
        .sort((a, b) => new Date(b.posted_at || 0) - new Date(a.posted_at || 0));
    });
  }
  return res.data;
}

function updateSeoIndex(change) {
  if (seoIndexCache.value) seoIndexCache.value = change(seoIndexCache.value);
  if (seoIndexCache.pending) seoIndexCache.changes.push(change);
}

const jobByIdCache = new Map();
const JOB_BY_ID_TTL = 10 * 60 * 1000;

function rememberJob(id, job) {
  if (!job) return;
  const key = String(id).toLowerCase();
  if (jobByIdCache.has(key)) jobByIdCache.delete(key);
  jobByIdCache.set(key, { at: Date.now(), job });
  if (jobByIdCache.size > 2000) jobByIdCache.delete(jobByIdCache.keys().next().value);
}

async function getJobById(id) {
  const rawId = String(id).slice(0, 64);
  const key = rawId.toLowerCase();
  const hit = jobByIdCache.get(key);
  if (hit && Date.now() - hit.at < JOB_BY_ID_TTL) return hit.job;
  try {
    const res = await axios.get(`${REST}/jobs?id=eq.${encodeURIComponent(rawId)}&select=*`, {
      headers,
      timeout: 12000,
    });
    const job = res.data[0] ? normalizeJob(res.data[0]) : null;
    rememberJob(key, job);
    return job;
  } catch (err) {
    if (hit) return hit.job;
    const indexed = lookupIndexedJob(key);
    if (indexed) return indexed;
    throw err;
  }
}

async function getFeaturedJobs(limit = 10) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 10, 50));
  const res = await axios.get(
    `${REST}/jobs?featured=eq.true&order=posted_at.desc&limit=${safeLimit}&select=*`,
    { headers, timeout: 8000 }
  );
  return (res.data || []).map((job) => normalizeJob(job));
}

async function deleteJobsByIds(ids) {
  const unique = [...new Set((ids || []).filter((id) => /^[0-9a-f-]{36}$/i.test(String(id))))];
  let removed = 0;
  for (let i = 0; i < unique.length; i += 20) {
    const chunk = unique.slice(i, i + 20);
    await axios.delete(`${REST}/jobs?id=in.(${chunk.join(",")})`, {
      headers: { ...headers, Prefer: "return=minimal" },
      timeout: 20000,
    });
    removed += chunk.length;
  }
  if (removed) {
    const ids = new Set(unique.map((id) => id.toLowerCase()));
    const keep = (job) => !ids.has(String(job.id || "").toLowerCase());
    // Remove only the deleted jobs; reloading every job just for these wastes
    // database egress.
    updateSeoIndex((rows) => rows.filter(keep));
    if (recentCache.value) {
      const jobs = recentCache.value.jobs.filter(keep);
      recentCache.value = { ...recentCache.value, jobs, total: jobs.length };
    }
    for (const hit of searchCache.values()) {
      hit.value = { ...hit.value, jobs: hit.value.jobs.filter(keep) };
    }
    for (const id of ids) jobByIdCache.delete(id);
    // Any list read already in flight may still contain the deleted jobs.
    listGeneration += 1;
    pendingReads.clear();
    countCache.value = null;
  }
  return removed;
}

async function logClick(jobId, userIp) {
  try {
    await axios.post(
      `${REST}/job_clicks`,
      { job_id: String(jobId).slice(0, 64), user_ip: String(userIp || "").slice(0, 64) },
      { headers: { ...headers, Prefer: "return=minimal" }, timeout: 5000 }
    );
  } catch (e) {
    // non-critical, ignore
  }
}

async function readCount(extra) {
  const params = new URLSearchParams();
  params.set("select", "id");
  if (extra) {
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
  }
  const res = await axios.get(`${REST}/jobs?${params.toString()}`, {
    headers: { ...headers, Prefer: "count=exact", Range: "0-0" },
    timeout: 8000,
    validateStatus: (status) => status === 200 || status === 206 || status === 416,
  });
  const header = res.headers["content-range"] || "";
  const match = String(header).match(/\/(\d+)\s*$/);
  return match ? Number(match[1]) : 0;
}

async function getJobCount() {
  if (countCache.value && Date.now() - countCache.at < COUNT_CACHE_TTL) {
    return countCache.value;
  }
  const since = new Date(Date.now() - MAX_JOB_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const [total, fresh] = await Promise.all([
    readCount(),
    readCount({ posted_at: `gte.${since}` }),
  ]);
  const value = {
    total,
    fresh,
    maxAgeDays: MAX_JOB_AGE_DAYS,
    asOf: new Date().toISOString(),
  };
  countCache.at = Date.now();
  countCache.value = value;
  return value;
}

async function getRecentJobs(limit = 40) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 40, 100));
  let value = recentCache.value;
  if (!value || Date.now() - recentCache.at > RECENT_CACHE_TTL) {
    const generation = listGeneration;
    value = await sharedRead("recent", async () => {
      const res = await axios.get(
        `${REST}/jobs?order=posted_at.desc&limit=1000&select=id,external_id,title,company,location,remote,type,description,apply_url,company_logo,logo_color,featured,source,posted_at,created_at`,
        { headers, timeout: 12000 }
      );
      const fresh = (res.data || []).filter((job) => isFresh(job));
      const prepared = prepareRecentJobs(fresh, { limit: 100, perCompany: 3 });
      if (generation === listGeneration) {
        recentCache.value = prepared;
        recentCache.at = Date.now();
      }
      return prepared;
    });
  }
  const all = value.jobs.filter((job) => isFresh(job));
  return { jobs: all.slice(0, safeLimit), total: all.length };
}

// ─── SEO index: every fresh job, light columns only ──────────
// Feeds the sitemaps, landing pages and company pages from memory so
// crawlers hitting thousands of pages don't hit Supabase each time.
const seoIndexCache = { at: 0, value: null, pending: null, changes: [] };
// The full index covers almost 60,000 jobs. Crawlers normally run every six
// hours, so keep this index for six hours instead of reloading it constantly.
const SEO_INDEX_TTL = 6 * 60 * 60 * 1000;
const SEO_INDEX_MAX = 60000;

async function loadSeoIndex() {
  const since = new Date(Date.now() - MAX_JOB_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const rows = [];
  for (let offset = 0; offset < SEO_INDEX_MAX; offset += 1000) {
    const params = new URLSearchParams();
    params.set("select", "id,title,company,location,remote,type,apply_url,posted_at");
    params.set("posted_at", `gte.${since}`);
    params.set("order", "posted_at.desc,id.asc");
    params.set("limit", "1000");
    params.set("offset", String(offset));
    const res = await axios.get(`${REST}/jobs?${params}`, { headers, timeout: 20000 });
    const data = Array.isArray(res.data) ? res.data : [];
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows
    .filter((job) => job.id && job.title && isUserFacingUrl(job.apply_url) && isFresh(job))
    .map((job) => normalizeJob(job));
}

function lookupIndexedJob(id) {
  const rows = seoIndexCache.value;
  if (!rows) return null;
  const key = String(id).toLowerCase();
  return rows.find((job) => String(job.id).toLowerCase() === key) || null;
}

// Longer caching should not keep expired jobs on landing pages. Prune only
// when the oldest cached job expires, without reading anything from Supabase.
let checkedSeoRows = null;
let nextSeoExpiry = -Infinity;

function pruneExpiredSeoIndex() {
  let rows = seoIndexCache.value;
  if (!rows) return;
  const now = Date.now();
  if (rows === checkedSeoRows && now <= nextSeoExpiry) return;
  if (rows.some((job) => !isFresh(job, now))) {
    rows = rows.filter((job) => isFresh(job, now));
    seoIndexCache.value = rows;
  }
  let oldest = Infinity;
  for (const job of rows) {
    const posted = new Date(job.posted_at).getTime();
    if (posted < oldest) oldest = posted;
  }
  checkedSeoRows = rows;
  nextSeoExpiry = oldest === Infinity
    ? Infinity
    : oldest + MAX_JOB_AGE_DAYS * 24 * 60 * 60 * 1000;
}

async function getSeoIndex() {
  pruneExpiredSeoIndex();
  if (seoIndexCache.value && Date.now() - seoIndexCache.at < SEO_INDEX_TTL) {
    return seoIndexCache.value;
  }
  if (!seoIndexCache.pending) {
    seoIndexCache.pending = loadSeoIndex()
      .then((rows) => {
        for (const change of seoIndexCache.changes) rows = change(rows);
        try {
          require("./seo").warm(rows);
        } catch (err) {
          console.error("[seo] warm failed:", err.message);
        }
        seoIndexCache.value = rows;
        seoIndexCache.at = Date.now();
        seoIndexCache.changes = [];
        return rows;
      })
      .catch((err) => {
        console.error("[seo] index refresh failed:", err.message);
        seoIndexCache.changes = [];
        if (seoIndexCache.value) return seoIndexCache.value;
        throw err;
      })
      .finally(() => {
        seoIndexCache.pending = null;
      });
  }
  // Serve the stale copy while a refresh runs, if there is one.
  if (seoIndexCache.value) return seoIndexCache.value;
  return seoIndexCache.pending;
}

async function findJobIdByExternalId(externalId) {
  const params = new URLSearchParams({ select: "id", external_id: `eq.${externalId}` });
  const res = await axios.get(`${REST}/jobs?${params}`, { headers, timeout: 8000 });
  return res.data?.[0]?.id || null;
}

function invalidateManualDeletion(id) {
  clearListCaches();
  jobByIdCache.clear();
  if (id) {
    const remove = (rows) => rows.filter((job) => String(job.id).toLowerCase() !== String(id).toLowerCase());
    updateSeoIndex(remove);
  } else {
    seoIndexCache.at = 0;
  }
}

async function listJobsByPrefix(prefix) {
  if (!/^[a-z0-9_-]+$/i.test(prefix || "")) throw new Error("bad prefix");
  const rows = [];
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams();
    params.set("select", "external_id,posted_at");
    params.set("external_id", `like.${prefix}*`);
    params.set("limit", "1000");
    params.set("offset", String(offset));
    const res = await axios.get(`${REST}/jobs?${params}`, { headers, timeout: 20000 });
    const data = Array.isArray(res.data) ? res.data : [];
    rows.push(...data);
    if (data.length < 1000) break;
    offset += data.length;
    if (offset > 40000) break;
  }
  return rows;
}

async function getPostedAtMap(ids) {
  const map = new Map();
  const unique = [...new Set((ids || []).filter(Boolean))];
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const params = new URLSearchParams();
    params.set("select", "external_id,posted_at");
    params.set("external_id", `in.(${chunk.join(",")})`);
    const res = await axios.get(`${REST}/jobs?${params}`, { headers, timeout: 20000 });
    for (const row of res.data || []) {
      if (row.external_id && row.posted_at) map.set(row.external_id, row.posted_at);
    }
  }
  return map;
}

async function deleteExternalIds(ids) {
  const unique = [...new Set((ids || []).filter((id) => /^[a-z0-9_-]+$/i.test(id)))];
  for (let i = 0; i < unique.length; i += 40) {
    const chunk = unique.slice(i, i + 40);
    const params = new URLSearchParams();
    params.set("external_id", `in.(${chunk.join(",")})`);
    await axios.delete(`${REST}/jobs?${params}`, {
      headers: { ...headers, Prefer: "return=minimal" },
      timeout: 20000,
    });
  }
  return unique.length;
}

async function deletePostedBefore(isoDate) {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(isoDate || "")) throw new Error("bad expiry date");
  const params = new URLSearchParams();
  params.set("posted_at", `lt.${isoDate}`);
  await axios.delete(`${REST}/jobs?${params}`, {
    headers: { ...headers, Prefer: "return=minimal" },
    timeout: 30000,
  });
}

module.exports = {
  searchJobs,
  upsertJobs,
  getJobById,
  getFeaturedJobs,
  getRecentJobs,
  getJobCount,
  getSeoIndex,
  deleteJobsByIds,
  logClick,
  listJobsByPrefix,
  getPostedAtMap,
  deleteExternalIds,
  deletePostedBefore,
  toRow,
  findJobIdByExternalId,
  invalidateManualDeletion,
};
