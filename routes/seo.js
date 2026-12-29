const express = require("express");
const router = express.Router();
const { getJobById, getSeoIndex, getRecentJobs } = require("../services/db");
const home = require("../services/home");
const seo = require("../services/seo");

// Public HTML pages served under www.goojob.io through Vercel rewrites:
//   /jobs/<title>-<company>-<uuid>   one page per job (JobPosting schema)
//   /jobs/<category>                 engineering, design, marketing, ...
//   /jobs/in/<place>                 london, accra, united-kingdom, ...
//   /remote-jobs
//   /companies/<company>
//   /sitemap.xml, /sitemaps/<name>.xml

const PAGE_CACHE = "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";
const SITEMAP_CACHE = "public, max-age=900, s-maxage=3600, stale-while-revalidate=86400";

function sendHtml(res, status, html, cache = PAGE_CACHE) {
  res.status(status);
  res.set("Content-Type", "text/html; charset=utf-8");
  res.set("Cache-Control", status === 200 ? cache : "public, max-age=300, s-maxage=600");
  if (status !== 200) res.set("X-Robots-Tag", "noindex, follow");
  res.send(html);
}

function sendXml(res, xml) {
  res.set("Content-Type", "application/xml; charset=utf-8");
  res.set("Cache-Control", SITEMAP_CACHE);
  res.send(xml);
}

function fail(res, err, label) {
  console.error(`[seo] ${label}:`, err.message);
  res.status(503).set("Retry-After", "120").set("Cache-Control", "no-store").send("Temporarily unavailable");
}

function pageNumber(value) {
  if (!/^[1-9]\d*$/.test(String(value || ""))) return null;
  const n = Number(value);
  return n > 10000 ? null : n;
}

function listingOr404(res, html) {
  if (!html) return sendHtml(res, 404, seo.renderNotFoundPage());
  return sendHtml(res, 200, html);
}

async function remoteListing(page) {
  const index = await getSeoIndex();
  const { jobs, total } = seo.selectJobs(index, { remote: true });
  return seo.renderListingPage({
    ...seo.REMOTE_PAGE,
    jobs,
    total,
    page,
    searchHref: seo.searchHref({ remote: true }),
    related: [
      { title: "Browse by role", links: seo.categoryLinks("remote") },
      { title: "Browse by location", links: seo.placeLinks(null, seo.placeCounts(index)) },
    ],
  });
}

async function categoryListing(slug, page) {
  const category = seo.CATEGORIES[slug];
  if (!category) return undefined;
  const index = await getSeoIndex();
  const { jobs, total } = seo.selectJobs(index, { q: category.q });
  return seo.renderListingPage({
    path: `/jobs/${slug}`,
    h1: category.h1,
    title: category.title,
    intro: category.intro,
    jobs,
    total,
    page,
    searchHref: seo.searchHref({ q: category.q }),
    related: [
      { title: "Browse by role", links: seo.categoryLinks(slug) },
      { title: "Browse by location", links: seo.placeLinks(null, seo.placeCounts(index)) },
    ],
  });
}

async function placeListing(rawSlug, page) {
  const slug = String(rawSlug).toLowerCase();
  const place = seo.PLACES[slug];
  if (!place) return undefined;
  if (rawSlug !== slug) return { redirect: seo.placePath(slug) };
  const index = await getSeoIndex();
  const { jobs, total } = seo.selectJobs(index, { location: place.name });
  return seo.renderListingPage({
    path: seo.placePath(slug),
    h1: `Jobs in ${place.name}`,
    title: `Jobs in ${place.name} — Apply Direct on the Company Site | Goojob`,
    intro: `Open roles in ${place.name} from employers' own career sites. Apply opens the official posting.`,
    jobs,
    total,
    page,
    searchHref: seo.searchHref({ location: place.name }),
    related: [
      { title: "Browse by role", links: seo.categoryLinks() },
      { title: "Other locations", links: seo.placeLinks(slug, seo.placeCounts(index)) },
    ],
  });
}

async function companyListing(rawSlug, page) {
  const index = await getSeoIndex();
  const company = seo.companiesFrom(index).get(String(rawSlug).toLowerCase());
  if (!company) return undefined;
  if (rawSlug !== company.slug) return { redirect: `/companies/${company.slug}` };
  const jobs = index.filter((job) => seo.slugify(job.company, 60) === company.slug);
  return seo.renderListingPage({
    path: `/companies/${company.slug}`,
    h1: `${company.name} jobs`,
    title: `${company.name} Jobs — ${jobs.length} Open Roles | Goojob`,
    intro: `Open roles at ${company.name}. Every Apply link goes straight to ${company.name}'s own posting.`,
    jobs,
    total: jobs.length,
    page,
    searchHref: seo.searchHref({ q: company.name }),
    related: [{ title: "Browse by role", links: seo.categoryLinks() }],
  });
}

// One URL per page. Trailing slashes and tracking queries are the duplicates
// Search Console reports; the canonical target is the path with neither.
router.use((req, res, next) => {
  const original = req.originalUrl || req.url || "/";
  const queryAt = original.indexOf("?");
  const pathOnly = queryAt === -1 ? original : original.slice(0, queryAt);
  const cleaned = pathOnly.length > 1 ? pathOnly.replace(/\/+$/, "") : pathOnly;
  if (cleaned !== pathOnly || queryAt !== -1) return res.redirect(301, cleaned || "/");
  return next();
});

function sendListing(res, result) {
  if (!result) return sendHtml(res, 404, seo.renderNotFoundPage());
  if (result.redirect) return res.redirect(301, result.redirect);
  return listingOr404(res, result);
}


// ─── Homepage ─────────────────────────────────────────────────
// www.goojob.io/ is rewritten here so the latest-jobs cards are current
// instead of the copy frozen into the frontend build. /home-shell on
// Vercel is the built homepage this route starts from.
const HOME_CACHE = "public, max-age=0, s-maxage=300, stale-while-revalidate=600";

router.get("/home", async (req, res) => {
  let shell;
  try {
    shell = await home.fetchShell();
  } catch (err) {
    console.error("[seo] home shell:", err.message);
    // Let Vercel serve its own static homepage instead of an error.
    return res.redirect(302, `${seo.SITE_ORIGIN}/home-shell`);
  }
  let jobs = null;
  try {
    jobs = (await getRecentJobs(40)).jobs || [];
  } catch (err) {
    console.error("[seo] home recent jobs:", err.message);
  }
  try {
    // Without fresh jobs, drop the build-time cards so no stale job link is served.
    sendHtml(res, 200, home.renderHome(shell, jobs || []), HOME_CACHE);
  } catch (err) {
    console.error("[seo] home render:", err.message);
    sendHtml(res, 200, shell, HOME_CACHE);
  }
});

// ─── Landing pages ────────────────────────────────────────────
router.get("/remote-jobs/page/:page", async (req, res) => {
  try {
    const page = pageNumber(req.params.page);
    if (page == null) return sendHtml(res, 404, seo.renderNotFoundPage());
    if (page === 1) return res.redirect(301, "/remote-jobs");
    sendListing(res, await remoteListing(page));
  } catch (err) {
    fail(res, err, "remote");
  }
});

router.get("/remote-jobs", async (req, res) => {
  try {
    sendListing(res, await remoteListing(1));
  } catch (err) {
    fail(res, err, "remote");
  }
});

router.get("/jobs/in/:place/page/:page", async (req, res) => {
  try {
    const page = pageNumber(req.params.page);
    if (page == null) return sendHtml(res, 404, seo.renderNotFoundPage());
    const slug = String(req.params.place).toLowerCase();
    if (!seo.PLACES[slug]) return sendHtml(res, 404, seo.renderNotFoundPage());
    if (page === 1) return res.redirect(301, seo.placePath(slug));
    sendListing(res, await placeListing(req.params.place, page));
  } catch (err) {
    fail(res, err, "place");
  }
});

router.get("/jobs/in/:place", async (req, res) => {
  try {
    sendListing(res, await placeListing(req.params.place, 1));
  } catch (err) {
    fail(res, err, "place");
  }
});

router.get("/companies/:company/page/:page", async (req, res) => {
  try {
    const page = pageNumber(req.params.page);
    if (page == null) return sendHtml(res, 404, seo.renderNotFoundPage());
    const company = String(req.params.company);
    if (page === 1) return res.redirect(301, `/companies/${company.toLowerCase()}`);
    sendListing(res, await companyListing(company, page));
  } catch (err) {
    fail(res, err, "company");
  }
});

router.get("/companies/:company", async (req, res) => {
  try {
    sendListing(res, await companyListing(req.params.company, 1));
  } catch (err) {
    fail(res, err, "company");
  }
});

router.get("/jobs/:slug/page/:page", async (req, res) => {
  try {
    const page = pageNumber(req.params.page);
    if (page == null) return sendHtml(res, 404, seo.renderNotFoundPage());
    const slug = String(req.params.slug);
    const categorySlug = slug.toLowerCase();
    if (!seo.CATEGORIES[categorySlug]) return sendHtml(res, 404, seo.renderNotFoundPage());
    if (slug !== categorySlug) {
      return res.redirect(301, page === 1 ? `/jobs/${categorySlug}` : `/jobs/${categorySlug}/page/${page}`);
    }
    if (page === 1) return res.redirect(301, `/jobs/${categorySlug}`);
    sendListing(res, await categoryListing(slug, page));
  } catch (err) {
    fail(res, err, "category");
  }
});

// ─── /jobs/<category> or /jobs/<slug>-<uuid> ─────────────────
router.get("/jobs/:slug", async (req, res) => {
  const slug = String(req.params.slug);
  const categorySlug = slug.toLowerCase();
  const category = seo.CATEGORIES[categorySlug];
  if (category) {
    try {
      if (slug !== categorySlug) return res.redirect(301, `/jobs/${categorySlug}`);
      return sendListing(res, await categoryListing(categorySlug, 1));
    } catch (err) {
      return fail(res, err, "category");
    }
  }

  const id = seo.jobIdFromSlug(slug);
  if (!id) return sendHtml(res, 404, seo.renderNotFoundPage());
  try {
    const job = await getJobById(id);
    // Removed by the crawler, or older than the 45-day window search uses:
    // tell Google it's gone so it drops out of Google for Jobs quickly.
    if (!job || !seo.isFresh(job)) return sendHtml(res, 410, seo.renderGonePage());

    const canonicalPath = seo.jobPath(job);
    if (`/jobs/${slug}` !== canonicalPath) return res.redirect(301, canonicalPath);

    let related = [];
    let similar = [];
    try {
      const index = await getSeoIndex();
      related = index
        .filter((other) => other.company === job.company && other.id !== job.id)
        .slice(0, 12);
      const cat = seo.categorySlugForTitle(job.title);
      if (cat) {
        const seen = new Set([job.id, ...related.map((other) => other.id)]);
        similar = seo.selectJobs(index, { q: seo.CATEGORIES[cat].q }).jobs
          .filter((other) => !seen.has(other.id))
          .slice(0, 8);
      }
    } catch {
      // the page still works without related jobs
    }
    sendHtml(res, 200, seo.renderJobPage(job, { related, similar }));
  } catch (err) {
    if (err.response?.status === 400) return sendHtml(res, 404, seo.renderNotFoundPage());
    fail(res, err, "job");
  }
});

// ─── Sitemaps ─────────────────────────────────────────────────
router.get("/sitemap.xml", async (req, res) => {
  try {
    sendXml(res, seo.sitemapIndex(await getSeoIndex()));
  } catch (err) {
    fail(res, err, "sitemap index");
  }
});

router.get("/sitemaps/:name.xml", async (req, res) => {
  try {
    const xml = seo.sitemapFile(String(req.params.name), await getSeoIndex());
    if (!xml) return res.status(404).send("Not found");
    sendXml(res, xml);
  } catch (err) {
    fail(res, err, "sitemap file");
  }
});

module.exports = router;
