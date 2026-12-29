// Sponsored jobs from a paid job ad network (Talroo, Talent.com, Jobg8,
// Lensa, ZipRecruiter, ...). They are kept apart from the direct index:
//
//   * They never enter the jobs table and never appear in `jobs`.
//   * Search returns them in a separate `sponsored` array, capped small.
//   * Their URL is the network's tracking link, used exactly as given.
//     The network counts the click there; rewriting it to the employer's
//     page would make the click unpaid and break the network's terms.
//
// Off unless SPONSORED_ENABLED=true and SPONSORED_FEED_URL is set.
// The feed is downloaded in the background and cached in memory, so
// search never waits on the network.

const axios = require("axios");
const cheerio = require("cheerio");
const { tokens, sameWord } = require("./search");
const { cleanDescription } = require("./normalize");

const REFRESH_MS = Math.max(5, Number(process.env.SPONSORED_REFRESH_MINUTES) || 30) * 60 * 1000;
const MAX_FEED_JOBS = 20000;
const DEFAULT_LIMIT = 3;

let cache = { jobs: [], loadedAt: 0, error: null };
let loading = null;

function config(env = process.env) {
  return {
    enabled: env.SPONSORED_ENABLED === "true" && Boolean(env.SPONSORED_FEED_URL),
    url: env.SPONSORED_FEED_URL || "",
    network: String(env.SPONSORED_NETWORK || "partner").slice(0, 40),
    limit: Math.min(Math.max(Number(env.SPONSORED_LIMIT) || DEFAULT_LIMIT, 1), 5),
  };
}

function clean(value, max = 300) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

// Feeds differ in tag names. Take the first field that is present.
function pick(get, names, max = 300) {
  for (const name of names) {
    const value = clean(get(name), max);
    if (value) return value;
  }
  return "";
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function normalizeJob(get, network, index) {
  const url = pick(get, ["url", "link", "tracking_url", "click_url", "apply_url", "joburl"]);
  const title = pick(get, ["title", "job_title", "jobtitle", "name"], 200);
  if (!title || !isHttpUrl(url)) return null;
  const city = pick(get, ["city"]);
  const state = pick(get, ["state", "region"]);
  const country = pick(get, ["country"]);
  const location = pick(get, ["location", "formatted_location"]) ||
    [city, state, country].filter(Boolean).join(", ");
  const id = pick(get, ["id", "job_id", "jobid", "reference", "referencenumber", "guid"]) || String(index);
  return {
    id: `sponsored_${network}_${id}`.slice(0, 120),
    title: clean(title, 200),
    company: pick(get, ["company", "company_name", "companyname", "employer"]),
    location,
    remote: /\bremote\b/i.test(`${title} ${location}`),
    type: pick(get, ["jobtype", "job_type", "type", "employment_type"]),
    description: cleanDescription(cheerio.load(pick(get, ["description", "snippet", "summary"], 2000)).text(), 300),
    posted_at: pick(get, ["date", "posted_at", "date_posted", "pubdate", "created"]),
    url,
    network,
    sponsored: true,
  };
}

function parseFeed(body, network) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const trimmed = text.trim();
  const jobs = [];

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const data = JSON.parse(trimmed);
    const list = Array.isArray(data) ? data : data.jobs || data.results || data.data || [];
    list.slice(0, MAX_FEED_JOBS).forEach((row, i) => {
      const lower = Object.fromEntries(Object.entries(row || {}).map(([k, v]) => [k.toLowerCase(), v]));
      const job = normalizeJob((name) => (typeof lower[name] === "object" ? "" : lower[name]), network, i);
      if (job) jobs.push(job);
    });
    return jobs;
  }

  const $ = cheerio.load(trimmed, { xmlMode: true });
  const nodes = $("job").length ? $("job") : $("item");
  nodes.slice(0, MAX_FEED_JOBS).each((i, el) => {
    const node = $(el);
    const get = (name) => {
      const child = node.children().filter((_, c) => String(c.name || "").toLowerCase() === name).first();
      return child.length ? child.text() : "";
    };
    const job = normalizeJob(get, network, i);
    if (job) jobs.push(job);
  });
  return jobs;
}

async function refreshFeed({ env = process.env, fetch = axios.get } = {}) {
  const cfg = config(env);
  if (!cfg.enabled) return cache;
  if (loading) return loading;
  loading = (async () => {
    try {
      const res = await fetch(cfg.url, {
        timeout: 30000,
        responseType: "text",
        maxContentLength: 200 * 1024 * 1024,
        headers: { "User-Agent": "Goojob/1.0 (+https://goojob.io)" },
      });
      const jobs = parseFeed(res.data, cfg.network);
      cache = { jobs, loadedAt: Date.now(), error: null };
      console.log(`[sponsored] loaded ${jobs.length} jobs from ${cfg.network}`);
    } catch (err) {
      // Keep the last good feed; sponsored jobs are optional.
      cache = { ...cache, error: err.message };
      console.error("[sponsored] feed failed:", err.message);
    } finally {
      loading = null;
    }
    return cache;
  })();
  return loading;
}

function setFeedForTest(jobs) {
  cache = { jobs, loadedAt: Date.now(), error: null };
}

// Every job word must match a title word. Location and remote, when
// asked for, must match too. Nothing matched means nothing is shown.
function matchSponsored(parsed, { jobs = cache.jobs, limit = config().limit } = {}) {
  const words = (parsed && parsed.keywords) || [];
  if (!words.length || !jobs.length) return [];
  const place = String(parsed.location || "").toLowerCase();
  const out = [];
  for (const job of jobs) {
    const titleWords = tokens(job.title);
    if (!words.every((w) => titleWords.some((t) => sameWord(w, t)))) continue;
    if (parsed.remote === true && !job.remote) continue;
    if (parsed.remote === false && job.remote) continue;
    if (place && !job.location.toLowerCase().includes(place)) continue;
    out.push(job);
    if (out.length >= limit) break;
  }
  return out;
}

function sponsoredFor(parsed) {
  const cfg = config();
  if (!cfg.enabled) return [];
  if (!cache.loadedAt || Date.now() - cache.loadedAt > REFRESH_MS) {
    refreshFeed().catch(() => {});
  }
  return matchSponsored(parsed, { limit: cfg.limit });
}

function sponsoredStatus() {
  const cfg = config();
  return {
    enabled: cfg.enabled,
    network: cfg.network,
    jobs: cache.jobs.length,
    loadedAt: cache.loadedAt ? new Date(cache.loadedAt).toISOString() : null,
    error: cache.error,
  };
}

module.exports = {
  config,
  parseFeed,
  refreshFeed,
  matchSponsored,
  sponsoredFor,
  sponsoredStatus,
  setFeedForTest,
};
