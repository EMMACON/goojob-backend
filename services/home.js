// ─────────────────────────────────────────────────────────────
// Homepage: the frontend build writes the homepage once, at deploy
// time, so its "Latest jobs" cards go stale and can link to job pages
// that now answer 410. /home serves that same HTML with the latest
// jobs filled in from the current recent-jobs list on every request.
// Vercel rewrites https://www.goojob.io/ to this route.
// ─────────────────────────────────────────────────────────────
const { jobPath, esc } = require("./seo");

const SHELL_URL = process.env.HOME_SHELL_URL || "https://www.goojob.io/home-shell";
const SHELL_TTL = 5 * 60 * 1000;
const LATEST_PLACEHOLDER = '<section id="latest-mount" hidden></section>';

let shellCache = { at: 0, html: "" };

async function fetchShell() {
  if (shellCache.html && Date.now() - shellCache.at < SHELL_TTL) return shellCache.html;
  try {
    const res = await fetch(SHELL_URL, {
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`home shell HTTP ${res.status}`);
    const html = await res.text();
    if (!html.includes('id="root"') || !findLatestSection(html)) throw new Error("home shell is missing the homepage markup");
    shellCache = { at: Date.now(), html };
    return html;
  } catch (err) {
    if (shellCache.html) return shellCache.html;
    throw err;
  }
}

// Finds the latest-jobs section (or its empty placeholder) and returns
// [start, end) offsets.
function findLatestSection(html) {
  const placeholder = html.indexOf(LATEST_PLACEHOLDER);
  if (placeholder >= 0) return [placeholder, placeholder + LATEST_PLACEHOLDER.length];
  const marker = html.indexOf('id="latest-mount"');
  if (marker < 0) return null;
  const start = html.lastIndexOf("<section", marker);
  const close = html.indexOf("</section>", marker);
  if (start < 0 || close < 0) return null;
  return [start, close + "</section>".length];
}

// Same formatting as formatJobLine / safeApplyUrl in the frontend.
function isRemotePhrase(loc) {
  return /^(remote|remotely|wfh|work from home)(\s*[-–—:,/|]\s*(worldwide|anywhere|global|only|ok|friendly))?$/i.test(loc.trim());
}

function cleanPlace(location) {
  let loc = String(location ?? "").replace(/[\u00a0\u200B-\u200D\uFEFF]/g, " ").replace(/\s+/g, " ").trim();
  if (!loc) return "";
  const deduped = [];
  for (const piece of loc.split(/\s*[·•|]\s*/).map((p) => p.trim()).filter(Boolean)) {
    if (/^remote$/i.test(piece) && deduped.some((p) => /^remote$/i.test(p))) continue;
    deduped.push(piece);
  }
  loc = deduped.join(" · ");
  if (isRemotePhrase(loc)) return "Remote";
  if (/^[.,\s]+(?:,\s*)?[a-z]{2}$/i.test(loc)) return "";
  if (!/[a-z]/i.test(loc)) return "";
  if (/^(n\/a|na|null|none|undefined|tbd|unknown)$/i.test(loc)) return "";
  loc = loc.replace(/^[.,\s]+/, "").replace(/[.,\s]+$/, "").trim();
  if (!loc || /^[.,\s]+(?:,\s*)?[a-z]{2}$/i.test(loc) || !/[a-z]/i.test(loc)) return "";
  loc = loc.replace(/,\s*([A-Za-z]{2})$/, (_, code) => `, ${code.toUpperCase()}`);
  if (/^[A-Za-z]{2}$/.test(loc)) loc = loc.toUpperCase();
  return loc;
}

function formatJobType(type) {
  if (type == null) return "";
  const raw = String(type).replace(/[\u00a0\u200B-\u200D\uFEFF]/g, " ").trim();
  if (!raw) return "";
  const key = raw.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  if (!key) return "";
  if (/intern/.test(key)) return "Internship";
  if (/part\s*time/.test(key)) return "Part-time";
  if (/contract|freelance|temporary|^temp$/.test(key)) return "Contract";
  if (/full\s*time|permanent/.test(key)) return "Full-time";
  return key.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function formatJobLine(job = {}) {
  const company = String(job.company || "").replace(/\s+/g, " ").trim();
  const place = cleanPlace(job.location);
  const flaggedRemote = Boolean(job.remote) || place === "Remote";
  const city = place === "Remote" ? "" : place;
  let text = city;
  let showRemoteTag = false;
  if (flaggedRemote && !city) text = "Remote";
  else if (flaggedRemote && city) showRemoteTag = true;
  const where = [text, showRemoteTag ? "Remote" : ""].filter(Boolean).join(" · ");
  return [company, where, formatJobType(job.type)].filter(Boolean).join(" · ");
}

function safeApplyUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function renderLatestSection(jobs) {
  const cards = [];
  for (const job of jobs) {
    const href = safeApplyUrl(job.apply_url);
    const title = String(job.title || "").trim();
    if (!href || !title) continue;
    const page = job.id ? jobPath(job) : "";
    const main = `<h3 class="latest-title">${esc(title)}</h3>
        <p class="latest-company">${esc(formatJobLine(job))}</p>`;
    cards.push(`<div class="latest-card">
      ${page ? `<a class="latest-card-main" href="${esc(page)}">${main}</a>` : `<span class="latest-card-main">${main}</span>`}
      <a class="latest-apply" href="${esc(href)}" target="_blank" rel="noopener nofollow" aria-label="Apply on ${esc(job.company || "the company")}'s site">Apply on ${esc(job.company || "the company")}'s site</a>
    </div>`);
  }
  if (!cards.length) return LATEST_PLACEHOLDER;
  return `<section class="latest-section" id="latest-mount" aria-labelledby="latest-heading">
    <h2 class="latest-heading" id="latest-heading">Latest jobs</h2>
    <div class="latest-list">${cards.join("")}</div>
  </section>`;
}

function seedJson(jobs) {
  return JSON.stringify(
    jobs
      .filter((job) => safeApplyUrl(job.apply_url) && job.title)
      .map((job) => ({
        id: job.id,
        title: job.title,
        company: job.company,
        location: job.location,
        remote: Boolean(job.remote),
        type: job.type,
        apply_url: safeApplyUrl(job.apply_url),
        logo_color: job.logo_color,
        source: job.source,
        source_type: job.source_type || "direct",
        posted_at: job.posted_at,
      }))
  ).replace(/</g, "\\u003c");
}

const SEED_RE = /<script type="application\/json" id="recent-data">[\s\S]*?<\/script>\n?/;

// Pure: returns the shell with fresh latest jobs. If there are no usable
// jobs, the latest section is left out rather than showing stale cards.
function renderHome(shell, jobs) {
  const span = findLatestSection(shell);
  if (!span) throw new Error("home shell is missing the latest-jobs section");
  const list = Array.isArray(jobs) ? jobs : [];
  let html = shell.slice(0, span[0]) + renderLatestSection(list) + shell.slice(span[1]);
  const seed = seedJson(list);
  const tag = seed === "[]" ? "" : `<script type="application/json" id="recent-data">${seed}</script>\n`;
  if (SEED_RE.test(html)) html = html.replace(SEED_RE, tag);
  else if (tag) html = html.replace("</body>", `${tag}</body>`);
  return html;
}

module.exports = { fetchShell, renderHome, renderLatestSection, findLatestSection, formatJobLine, SHELL_URL };
