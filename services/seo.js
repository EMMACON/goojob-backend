// ─────────────────────────────────────────────────────────────
// SEO pages: one crawlable HTML page per job, landing pages for
// categories / places / companies, JobPosting structured data, and
// the XML sitemaps. Vercel rewrites these paths on www.goojob.io to
// this server, so every URL here is published under SITE_ORIGIN.
//
// Everything in this file is pure (no network) so it can be tested.
// ─────────────────────────────────────────────────────────────
const { lookupPlace, fold, citiesInCountry } = require("./places");
const { MAX_JOB_AGE_DAYS, rankJobs, parseSearchQuery, isFresh } = require("./search");

const SITE_ORIGIN = (process.env.SITE_ORIGIN || "https://www.goojob.io").replace(/\/+$/, "");
const PUBLIC_API_URL = (
  process.env.PUBLIC_API_URL || "https://goojob-backend-production.up.railway.app"
).replace(/\/+$/, "");
const GTM_ID = "GTM-TJZLWC74";
const ADS_ID = "AW-18593450469";
const LANDING_LIMIT = 50;
const JOBS_PER_SITEMAP = 10000;
const DAY_MS = 24 * 60 * 60 * 1000;

const UUID_AT_END = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

// ─── URLs ─────────────────────────────────────────────────────
// Keep slugify / jobPath identical to src/jobUrl.js in the frontend.
function slugify(value, max = 80) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

function jobSlug(job) {
  return [slugify(job.title, 60), slugify(job.company, 30)].filter(Boolean).join("-");
}

function jobPath(job) {
  const base = jobSlug(job);
  return `/jobs/${base ? `${base}-` : ""}${job.id}`;
}

function jobIdFromSlug(slug) {
  const match = String(slug || "").match(UUID_AT_END);
  return match ? match[1].toLowerCase() : null;
}

function companyPath(company) {
  const slug = slugify(company, 60);
  return slug ? `/companies/${slug}` : "";
}

// ─── Landing page catalogue ───────────────────────────────────
const CATEGORIES = {
  engineering: {
    q: "engineer",
    h1: "Engineering jobs",
    title: "Engineering Jobs — Apply Direct on the Company Site | Goojob",
    intro: "Software, data, hardware and other engineering roles, each linked straight to the employer's own posting.",
  },
  design: {
    q: "designer",
    h1: "Design jobs",
    title: "Designer Jobs — Product, UX & Graphic Design | Goojob",
    intro: "Product, UX, UI and graphic design roles. Apply opens the official posting on the company's site.",
  },
  marketing: {
    q: "marketing",
    h1: "Marketing jobs",
    title: "Marketing Jobs — Apply Direct on the Company Site | Goojob",
    intro: "Marketing, growth, content and brand roles, linked straight to the employer's posting.",
  },
  sales: {
    q: "sales",
    h1: "Sales jobs",
    title: "Sales Jobs — Account Executive, SDR & More | Goojob",
    intro: "Sales, business development and account roles. No middlemen: Apply goes to the company's own page.",
  },
  data: {
    q: "data",
    h1: "Data jobs",
    title: "Data Jobs — Analyst, Scientist & Engineer Roles | Goojob",
    intro: "Data analyst, data scientist and data engineering roles, each linked to the official posting.",
  },
  internships: {
    q: "internship",
    h1: "Internships",
    title: "Internships — Apply Direct on the Company Site | Goojob",
    intro: "Internships and student roles from employers' own career sites.",
  },
};

const REMOTE_PAGE = {
  path: "/remote-jobs",
  h1: "Remote jobs",
  title: "Remote Jobs — Work From Anywhere, Apply Direct | Goojob",
  intro: "Remote roles from companies' own career sites. Apply opens the official posting, not a job board copy.",
};

const PLACE_NAMES = [
  "United States", "United Kingdom", "Canada", "Germany", "Ireland", "Netherlands",
  "France", "Spain", "India", "Singapore", "Australia", "United Arab Emirates",
  "Ghana", "Nigeria", "Kenya", "South Africa",
  "London", "New York", "San Francisco", "Seattle", "Austin", "Chicago", "Boston",
  "Toronto", "Berlin", "Dublin", "Amsterdam", "Paris", "Sydney",
  "Accra", "Lagos", "Nairobi", "Johannesburg", "Dubai", "Bangalore",
];

const PLACES = {};
for (const name of PLACE_NAMES) {
  const place = lookupPlace(name);
  if (!place) continue;
  PLACES[slugify(name)] = { name: place.label || name };
}

function placePath(slug) {
  return `/jobs/in/${slug}`;
}

// ─── HTML helpers ─────────────────────────────────────────────
function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// JSON inside <script> must not be able to close the tag.
function jsonForScript(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function safeUrl(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    return parsed.href;
  } catch {
    return "";
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function plainText(text) {
  return String(text ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function truncate(text, max) {
  const value = plainText(text);
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trim()}…`;
}

function jobLine(job) {
  const parts = [job.company, job.location, job.remote && !/remote/i.test(job.location || "") ? "Remote" : "", job.type];
  return parts.map((part) => String(part || "").trim()).filter(Boolean).join(" · ");
}

function timeAgo(iso, now = Date.now()) {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const days = Math.floor((now - t) / DAY_MS);
  if (days <= 0) return "Posted today";
  if (days === 1) return "Posted yesterday";
  if (days < 30) return `Posted ${days} days ago`;
  return "Posted 30+ days ago";
}

// ─── Structured data ──────────────────────────────────────────
const EMPLOYMENT_TYPES = {
  "Full-time": "FULL_TIME",
  "Part-time": "PART_TIME",
  Contract: "CONTRACTOR",
  Internship: "INTERN",
};

function addressFor(location) {
  const parts = String(location || "")
    .split(/\s*·\s*/)[0]
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^remote$/i.test(part));
  if (!parts.length) return null;
  let country = "";
  for (const part of [...parts].reverse()) {
    const place = lookupPlace(part);
    if (place) {
      country = place.kind === "country" ? place.name : place.country;
      break;
    }
  }
  const address = { "@type": "PostalAddress", addressLocality: parts[0] };
  if (parts.length > 2) address.addressRegion = parts[1];
  if (country) address.addressCountry = country;
  else if (parts.length > 1) address.addressCountry = parts[parts.length - 1];
  return address;
}

function validThrough(job) {
  const posted = new Date(job.posted_at).getTime();
  const base = Number.isNaN(posted) ? Date.now() : posted;
  return new Date(base + MAX_JOB_AGE_DAYS * DAY_MS).toISOString();
}

function jobPostingSchema(job) {
  const description = plainText(job.description) ||
    `${job.title} at ${job.company}. Apply on the company's own posting.`;
  const schema = {
    "@context": "https://schema.org/",
    "@type": "JobPosting",
    title: job.title,
    description: `<p>${esc(description)}</p>`,
    identifier: { "@type": "PropertyValue", name: job.company, value: String(job.id) },
    datePosted: new Date(job.posted_at || Date.now()).toISOString(),
    validThrough: validThrough(job),
    hiringOrganization: { "@type": "Organization", name: job.company },
    url: `${SITE_ORIGIN}${jobPath(job)}`,
  };
  const employment = EMPLOYMENT_TYPES[job.type];
  if (employment) schema.employmentType = employment;
  if (job.company_logo && safeUrl(job.company_logo)) schema.hiringOrganization.logo = job.company_logo;

  const address = addressFor(job.location);
  if (address) schema.jobLocation = { "@type": "Place", address };
  if (job.remote) {
    schema.jobLocationType = "TELECOMMUTE";
    // Google requires an applicant location for remote roles. Use the
    // country we can read from the location, or say "anywhere" honestly.
    schema.applicantLocationRequirements = address?.addressCountry
      ? { "@type": "Country", name: address.addressCountry }
      : { "@type": "Country", name: "Worldwide" };
  }
  return schema;
}

function breadcrumbSchema(items) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: `${SITE_ORIGIN}${item.path}`,
    })),
  };
}

// ─── Page shell ───────────────────────────────────────────────
const WORDMARK = `<span class="g1">Goo</span><span class="g2">job</span>`;

const EXTRA_CSS = `
.seo-main{max-width:760px;margin:0 auto;padding:28px 20px 64px}
.crumbs{font-size:13px;color:var(--muted,#595959);margin-bottom:14px}
.crumbs a{color:inherit}
.seo-main h1{font-family:Fraunces,Georgia,serif;font-size:30px;line-height:1.2;margin-bottom:8px;color:#111}
.seo-lede{font-size:15.5px;line-height:1.6;color:#3a3a3a;margin-bottom:18px}
.job-meta{font-size:15px;color:#3a3a3a;margin-bottom:6px}
.job-meta a{color:#111;font-weight:600}
.job-posted-line{font-size:13px;color:var(--muted,#595959);margin-bottom:18px}
.job-desc{font-size:15.5px;line-height:1.65;color:#2b2b2b;margin:18px 0 22px;white-space:pre-line}
.apply-big{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 28px;border-radius:999px;background:#111;color:#fff;font-weight:700;text-decoration:none;font-size:16px}
.apply-big:hover{opacity:.9}
.apply-note{font-size:13px;color:var(--muted,#595959);margin-top:10px}
.seo-section{margin-top:36px}
.seo-section h2{font-size:15px;font-weight:700;text-transform:uppercase;letter-spacing:.5px;color:#333;margin-bottom:12px}
.seo-links{display:flex;flex-wrap:wrap;gap:8px}
.seo-links a{display:inline-block;padding:8px 14px;border:1.5px solid #e0e0da;border-radius:999px;font-size:14px;color:#333;text-decoration:none;background:#fff}
.seo-links a:hover{border-color:#111;color:#111}
.latest-list{display:flex;flex-direction:column;gap:10px}
.latest-card{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;background:#fff;border:1px solid #ecece6;border-radius:14px}
.latest-card-main{flex:1;min-width:0;text-decoration:none;color:inherit}
.latest-card-main:hover .latest-title{text-decoration:underline}
.latest-title{font-size:15px;font-weight:600;color:#1a1a1a}
.latest-company{font-size:13px;color:var(--muted,#595959);margin-top:2px}
.latest-apply{font-size:13px;font-weight:600;color:#14632a;flex-shrink:0;text-decoration:none}
.more-link{display:inline-block;margin-top:16px;font-weight:600;color:#111}
`;

function headHtml({ title, description, canonical, robots, jsonLd = [] }) {
  const scripts = jsonLd
    .map((data) => `<script type="application/ld+json">${jsonForScript(data)}</script>`)
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${GTM_ID}');</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=${ADS_ID}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${ADS_ID}');</script>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="google-site-verification" content="BKYqMyh3-O3IZlsIpA8CF4z8tSMgYmYdBW2cPzC1q80" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
${robots ? `<meta name="robots" content="${esc(robots)}" />` : ""}
${canonical ? `<link rel="canonical" href="${esc(canonical)}" />` : ""}
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Fraunces:wght@700&display=swap" rel="stylesheet" />
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="icon" type="image/png" href="/favicon-32.png" sizes="32x32" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<link rel="stylesheet" href="/site.css" />
<style>${EXTRA_CSS}</style>
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Goojob" />
${canonical ? `<meta property="og:url" content="${esc(canonical)}" />` : ""}
<meta property="og:image" content="${SITE_ORIGIN}/og.png" />
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${esc(title)}" />
<meta name="twitter:description" content="${esc(description)}" />
<meta name="twitter:image" content="${SITE_ORIGIN}/og.png" />
${scripts}
</head>`;
}

function searchFormHtml() {
  return `<form class="search-form" role="search" action="/search" method="get">
    <div class="search-box">
      <label class="sr-only" for="q">Search jobs</label>
      <span class="search-icon" aria-hidden="true">⌕</span>
      <input id="q" class="search-input" type="search" name="q" aria-label="Search jobs" placeholder="Job title, company, or skill..." autocomplete="off" />
      <label class="sr-only" for="location">Location</label>
      <input id="location" class="search-input loc-input" type="text" name="location" aria-label="Location" placeholder="City or country" autocomplete="off" />
      <button class="search-btn" type="submit">Search</button>
    </div>
  </form>`;
}

function footerHtml() {
  const year = new Date().getFullYear();
  return `<footer class="site-footer">
    <nav class="footer-nav" aria-label="Footer"><a href="/">Home</a><a href="/remote-jobs">Remote jobs</a><a href="/about">About</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/contact">Contact</a></nav>
    <div class="site-footer-row"><a class="footer-email" href="mailto:contact@goojob.io">contact@goojob.io</a></div>
    <p class="footer-copy">© ${year} Goojob</p>
  </footer>`;
}

// Logs Apply clicks the same way the React app does (GA event + click count).
const APPLY_SCRIPT = `<script>
document.addEventListener('click',function(e){
  var a=e.target.closest&&e.target.closest('a[data-apply]');if(!a)return;
  try{if(typeof gtag==='function')gtag('event','apply_click',{job_title:a.getAttribute('data-title')||'',company:a.getAttribute('data-company')||''});}catch(_){}
  var id=a.getAttribute('data-apply');
  if(id){try{fetch('${PUBLIC_API_URL}/api/jobs/'+encodeURIComponent(id)+'/click',{method:'POST',keepalive:true});}catch(_){}}
});
</script>`;

function pageHtml({ head, body }) {
  return `${headHtml(head)}
<body>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${GTM_ID}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<div class="page-wrap">
  <div class="top-bar">
    <a class="wordmark-sm" href="/" aria-label="Goojob home">${WORDMARK}</a>
    <div class="search-wrap">${searchFormHtml()}</div>
  </div>
  ${body}
  ${footerHtml()}
</div>
${APPLY_SCRIPT}
</body>
</html>`;
}

function crumbsHtml(items) {
  return `<nav class="crumbs" aria-label="Breadcrumb">${items
    .map((item, i) => (i === items.length - 1 ? esc(item.name) : `<a href="${esc(item.path)}">${esc(item.name)}</a>`))
    .join(" › ")}</nav>`;
}

function applyAttrs(job) {
  return `data-apply="${esc(job.id)}" data-title="${esc(job.title)}" data-company="${esc(job.company)}"`;
}

function jobCardHtml(job) {
  const apply = safeUrl(job.apply_url);
  const applyLink = apply
    ? `<a class="latest-apply" href="${esc(apply)}" target="_blank" rel="noopener nofollow" ${applyAttrs(job)} aria-label="Apply to ${esc(job.title)} at ${esc(job.company)}">Apply</a>`
    : "";
  return `<div class="latest-card">
    <a class="latest-card-main" href="${esc(jobPath(job))}">
      <h3 class="latest-title">${esc(job.title)}</h3>
      <p class="latest-company">${esc(jobLine(job))}</p>
    </a>
    ${applyLink}
  </div>`;
}

function linkChips(links) {
  return `<div class="seo-links">${links.map((l) => `<a href="${esc(l.path)}">${esc(l.name)}</a>`).join("")}</div>`;
}

function categoryLinks(exclude) {
  const links = Object.entries(CATEGORIES)
    .filter(([slug]) => slug !== exclude)
    .map(([slug, cat]) => ({ path: `/jobs/${slug}`, name: cat.h1 }));
  if (exclude !== "remote") links.unshift({ path: REMOTE_PAGE.path, name: REMOTE_PAGE.h1 });
  return links;
}

function placeLinks(exclude, counts) {
  return Object.entries(PLACES)
    .filter(([slug]) => slug !== exclude && (!counts || (counts.get(slug) || 0) > 0))
    .map(([slug, place]) => ({ path: placePath(slug), name: `Jobs in ${place.name}` }));
}

// ─── Job page ─────────────────────────────────────────────────
function renderJobPage(job, { related = [], now = Date.now() } = {}) {
  const canonical = `${SITE_ORIGIN}${jobPath(job)}`;
  const apply = safeUrl(job.apply_url);
  const host = hostOf(apply);
  const where = [job.location, job.remote && !/remote/i.test(job.location || "") ? "Remote" : ""]
    .filter(Boolean)
    .join(" · ");
  const title = `${job.title} at ${job.company}${where ? ` — ${where}` : ""} | Goojob`;
  const description = truncate(
    plainText(job.description) ||
      `${job.title} at ${job.company}${where ? ` in ${where}` : ""}. Apply directly on ${job.company}'s own posting.`,
    155
  );
  const cPath = companyPath(job.company);
  const crumbs = [
    { name: "Home", path: "/" },
    ...(cPath ? [{ name: `${job.company} jobs`, path: cPath }] : []),
    { name: job.title, path: jobPath(job) },
  ];

  const desc = plainText(job.description);
  const relatedHtml = related.length
    ? `<section class="seo-section"><h2>More jobs at ${esc(job.company)}</h2><div class="latest-list">${related
        .map(jobCardHtml)
        .join("")}</div>${cPath ? `<a class="more-link" href="${esc(cPath)}">All ${esc(job.company)} jobs →</a>` : ""}</section>`
    : "";

  const body = `<main class="seo-main">
    ${crumbsHtml(crumbs)}
    <h1>${esc(job.title)}</h1>
    <p class="job-meta">${cPath ? `<a href="${esc(cPath)}">${esc(job.company)}</a>` : esc(job.company)}${where ? ` · ${esc(where)}` : ""}${job.type ? ` · ${esc(job.type)}` : ""}</p>
    <p class="job-posted-line">${esc(timeAgo(job.posted_at, now))}</p>
    ${apply ? `<a class="apply-big" href="${esc(apply)}" target="_blank" rel="noopener nofollow" ${applyAttrs(job)}>Apply on ${esc(host || "company site")}</a>
    <p class="apply-note">Apply opens the official posting for this role on ${esc(job.company)}'s site. Goojob doesn't take applications.</p>` : ""}
    ${desc ? `<div class="job-desc">${esc(desc)}</div>` : ""}
    ${apply && desc ? `<a class="apply-big" href="${esc(apply)}" target="_blank" rel="noopener nofollow" ${applyAttrs(job)}>Apply</a>` : ""}
    ${relatedHtml}
    <section class="seo-section"><h2>Browse jobs</h2>${linkChips(categoryLinks())}</section>
  </main>`;

  return pageHtml({
    head: { title, description, canonical, jsonLd: [jobPostingSchema(job), breadcrumbSchema(crumbs)] },
    body,
  });
}

function renderGonePage() {
  const body = `<main class="seo-main">
    <h1>This job is no longer listed</h1>
    <p class="seo-lede">The role was closed or removed by the employer. Search for similar roles, or browse below.</p>
    <section class="seo-section"><h2>Browse jobs</h2>${linkChips(categoryLinks())}</section>
  </main>`;
  return pageHtml({
    head: {
      title: "Job no longer listed | Goojob",
      description: "This job is no longer listed on Goojob.",
      robots: "noindex, follow",
    },
    body,
  });
}

function renderNotFoundPage() {
  const body = `<main class="seo-main">
    <h1>Page not found</h1>
    <p class="seo-lede">That page doesn't exist. Try a search, or browse below.</p>
    <section class="seo-section"><h2>Browse jobs</h2>${linkChips(categoryLinks())}</section>
  </main>`;
  return pageHtml({
    head: { title: "Not found | Goojob", description: "Page not found.", robots: "noindex, follow" },
    body,
  });
}

// ─── Landing pages ────────────────────────────────────────────
function renderListingPage({ path, h1, title, intro, jobs, total, searchHref, related = [], now = Date.now() }) {
  const canonical = `${SITE_ORIGIN}${path}`;
  const shown = jobs.slice(0, LANDING_LIMIT);
  const countLine = total
    ? `${total.toLocaleString("en-US")} open ${total === 1 ? "role" : "roles"} right now, updated several times a day.`
    : "No open roles right now. New postings are added several times a day.";
  const description = truncate(`${intro} ${countLine}`, 155);
  const crumbs = [{ name: "Home", path: "/" }, { name: h1, path }];

  const listSchema = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: h1,
    numberOfItems: shown.length,
    itemListElement: shown.map((job, index) => ({
      "@type": "ListItem",
      position: index + 1,
      url: `${SITE_ORIGIN}${jobPath(job)}`,
      name: job.title,
    })),
  };

  const body = `<main class="seo-main">
    ${crumbsHtml(crumbs)}
    <h1>${esc(h1)}</h1>
    <p class="seo-lede">${esc(intro)} ${esc(countLine)}</p>
    ${shown.length ? `<div class="latest-list">${shown.map(jobCardHtml).join("")}</div>` : ""}
    ${searchHref && total > shown.length ? `<a class="more-link" href="${esc(searchHref)}">See all ${total.toLocaleString("en-US")} →</a>` : ""}
    ${related
      .filter((group) => group.links.length)
      .map((group) => `<section class="seo-section"><h2>${esc(group.title)}</h2>${linkChips(group.links)}</section>`)
      .join("")}
  </main>`;

  return pageHtml({
    head: {
      title,
      description,
      canonical,
      robots: total ? "" : "noindex, follow",
      jsonLd: [listSchema, breadcrumbSchema(crumbs)],
    },
    body,
  });
}

function searchHref({ q = "", remote, location = "" }) {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (remote === true) params.set("remote", "true");
  if (location) params.set("location", location);
  const s = params.toString();
  return s ? `/search?${s}` : "/search";
}

// Per-index caches. The index array is replaced on every refresh, so a
// WeakMap keyed by that array drops the old results on its own.
const placeCountCache = new WeakMap();
const companyCache = new WeakMap();
const selectCache = new WeakMap();
// Landing pages warm about 42 queries (remote, 6 categories, the places).
// Anything past this is dropped, oldest first, so a burst of odd searches
// cannot keep a copy of the whole index for every string someone types.
const SELECT_CACHE_MAX = 64;

function selectCacheKey(parsed) {
  return JSON.stringify([
    parsed.keywords,
    parsed.location,
    parsed.remote === true ? 1 : parsed.remote === false ? 0 : null,
    parsed.type || "",
    parsed.hybrid === true,
  ]);
}

// Rank the cached fresh index in memory: same matcher as /api/jobs/search.
function selectJobs(index, query = {}) {
  let byKey = selectCache.get(index);
  if (!byKey) {
    byKey = new Map();
    selectCache.set(index, byKey);
  }
  const parsed = parseSearchQuery(query);
  const key = selectCacheKey(parsed);
  if (byKey.has(key)) {
    const hit = byKey.get(key);
    byKey.delete(key);
    byKey.set(key, hit);
    return hit;
  }
  const value = rankJobs(index, parsed);
  byKey.set(key, value);
  while (byKey.size > SELECT_CACHE_MAX) byKey.delete(byKey.keys().next().value);
  return value;
}

// Do the heavy work once per index refresh, before a visitor waits on it.
function warm(index) {
  if (!Array.isArray(index)) return;
  placeCounts(index);
  companiesFrom(index);
  selectJobs(index, { remote: true });
  for (const cat of Object.values(CATEGORIES)) selectJobs(index, { q: cat.q });
  for (const place of Object.values(PLACES)) selectJobs(index, { location: place.name });
}

// Same answers as matchesPlace, without rebuilding city lists and regular
// expressions for every job. That scan was about 13s per page, so a phone
// sat on the browser loading bar until the request died.
const PLACE_MATCH = new Map();
for (const [slug, place] of Object.entries(PLACES)) {
  const looked = lookupPlace(place.name);
  const phrases = new Set();
  const codes = new Set();
  const addPhrase = (value) => {
    const folded = fold(value);
    if (folded.length > 3) phrases.add(folded);
  };
  if (looked?.kind === "country") {
    addPhrase(looked.name);
    for (const city of citiesInCountry(looked.name)) {
      const folded = fold(city);
      // matchesPlace uses a substring for names of 6+ characters and a
      // whole word for shorter ones (so "Accra" counts for Ghana).
      if (folded.length >= 6) phrases.add(folded);
      else for (const token of folded.split(/[^a-z0-9]+/)) if (token) codes.add(token);
    }
    phrases.add("worldwide");
    phrases.add("anywhere");
    if (looked.code) codes.add(looked.code);
  } else {
    addPhrase(place.name);
  }
  PLACE_MATCH.set(slug, { phrases: [...phrases], codes });
}

function placeCounts(index) {
  const cached = placeCountCache.get(index);
  if (cached) return cached;
  const counts = new Map();
  for (const slug of PLACE_MATCH.keys()) counts.set(slug, 0);
  // Many jobs share a location string. Fold and test each distinct one once.
  const byLocation = new Map();
  for (const job of index) {
    const key = String(job.location ?? "");
    byLocation.set(key, (byLocation.get(key) || 0) + 1);
  }
  for (const [raw, count] of byLocation) {
    const loc = fold(raw);
    if (!loc) continue;
    const tokens = new Set(loc.split(/[^a-z0-9]+/));
    for (const [slug, { phrases, codes }] of PLACE_MATCH) {
      let hit = false;
      for (const phrase of phrases) {
        if (loc.includes(phrase)) {
          hit = true;
          break;
        }
      }
      if (!hit) {
        for (const code of codes) {
          if (tokens.has(code)) {
            hit = true;
            break;
          }
        }
      }
      if (hit) counts.set(slug, counts.get(slug) + count);
    }
  }
  placeCountCache.set(index, counts);
  return counts;
}

function companiesFrom(index) {
  const cached = companyCache.get(index);
  if (cached) return cached;
  const map = new Map();
  for (const job of index) {
    const slug = slugify(job.company, 60);
    if (!slug) continue;
    const hit = map.get(slug);
    if (hit) hit.count += 1;
    else map.set(slug, { slug, name: job.company, count: 1, latest: job.posted_at });
  }
  companyCache.set(index, map);
  return map;
}

// ─── Sitemaps ─────────────────────────────────────────────────
const STATIC_PATHS = ["/", "/about", "/contact", "/privacy", "/terms"];

function isoDate(value) {
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

function urlset(entries) {
  const rows = entries
    .map((e) => `  <url><loc>${esc(`${SITE_ORIGIN}${e.path}`)}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ""}</url>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows}\n</urlset>\n`;
}

function sitemapIndex(index, now = Date.now()) {
  const today = isoDate(now);
  const files = ["pages", "landing", "companies"];
  const jobFiles = Math.max(1, Math.ceil(index.length / JOBS_PER_SITEMAP));
  for (let i = 1; i <= jobFiles; i += 1) files.push(`jobs-${i}`);
  const rows = files
    .map((name) => `  <sitemap><loc>${SITE_ORIGIN}/sitemaps/${name}.xml</loc><lastmod>${today}</lastmod></sitemap>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows}\n</sitemapindex>\n`;
}

function sitemapFile(name, index) {
  if (name === "pages") return urlset(STATIC_PATHS.map((path) => ({ path })));
  if (name === "landing") {
    const entries = [];
    if (selectJobs(index, { remote: true }).total) entries.push({ path: REMOTE_PAGE.path });
    for (const [slug, cat] of Object.entries(CATEGORIES)) {
      if (selectJobs(index, { q: cat.q }).total) entries.push({ path: `/jobs/${slug}` });
    }
    const counts = placeCounts(index);
    for (const slug of Object.keys(PLACES)) {
      if ((counts.get(slug) || 0) > 0) entries.push({ path: placePath(slug) });
    }
    return urlset(entries);
  }
  if (name === "companies") {
    return urlset(
      [...companiesFrom(index).values()].map((c) => ({ path: `/companies/${c.slug}`, lastmod: isoDate(c.latest) }))
    );
  }
  const match = /^jobs-(\d+)$/.exec(name);
  if (match) {
    const page = Number(match[1]);
    const slice = index.slice((page - 1) * JOBS_PER_SITEMAP, page * JOBS_PER_SITEMAP);
    if (!slice.length && page > 1) return null;
    return urlset(slice.map((job) => ({ path: jobPath(job), lastmod: isoDate(job.posted_at) })));
  }
  return null;
}

module.exports = {
  SITE_ORIGIN,
  CATEGORIES,
  REMOTE_PAGE,
  PLACES,
  LANDING_LIMIT,
  JOBS_PER_SITEMAP,
  slugify,
  jobSlug,
  jobPath,
  jobIdFromSlug,
  companyPath,
  placePath,
  esc,
  jsonForScript,
  jobPostingSchema,
  addressFor,
  renderJobPage,
  renderGonePage,
  renderNotFoundPage,
  renderListingPage,
  searchHref,
  selectJobs,
  warm,
  placeCounts,
  companiesFrom,
  categoryLinks,
  placeLinks,
  sitemapIndex,
  sitemapFile,
  isFresh,
};
