const express = require("express");
const router = express.Router();
const { getJobById, getSeoIndex } = require("../services/db");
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

// ─── Landing pages ────────────────────────────────────────────
router.get("/remote-jobs", async (req, res) => {
  try {
    const index = await getSeoIndex();
    const { jobs, total } = seo.selectJobs(index, { remote: true });
    const html = seo.renderListingPage({
      ...seo.REMOTE_PAGE,
      jobs,
      total,
      searchHref: seo.searchHref({ remote: true }),
      related: [
        { title: "Browse by role", links: seo.categoryLinks("remote") },
        { title: "Browse by location", links: seo.placeLinks(null, seo.placeCounts(index)) },
      ],
    });
    sendHtml(res, 200, html);
  } catch (err) {
    fail(res, err, "remote");
  }
});

router.get("/jobs/in/:place", async (req, res) => {
  try {
    const slug = String(req.params.place).toLowerCase();
    const place = seo.PLACES[slug];
    if (!place) return sendHtml(res, 404, seo.renderNotFoundPage());
    if (req.params.place !== slug) return res.redirect(301, seo.placePath(slug));
    const index = await getSeoIndex();
    const { jobs, total } = seo.selectJobs(index, { location: place.name });
    const html = seo.renderListingPage({
      path: seo.placePath(slug),
      h1: `Jobs in ${place.name}`,
      title: `Jobs in ${place.name} — Apply Direct on the Company Site | Goojob`,
      intro: `Open roles in ${place.name} from employers' own career sites. Apply opens the official posting.`,
      jobs,
      total,
      searchHref: seo.searchHref({ location: place.name }),
      related: [
        { title: "Browse by role", links: seo.categoryLinks() },
        { title: "Other locations", links: seo.placeLinks(slug, seo.placeCounts(index)) },
      ],
    });
    sendHtml(res, 200, html);
  } catch (err) {
    fail(res, err, "place");
  }
});

router.get("/companies/:company", async (req, res) => {
  try {
    const slug = String(req.params.company);
    const index = await getSeoIndex();
    const company = seo.companiesFrom(index).get(slug.toLowerCase());
    if (!company) return sendHtml(res, 404, seo.renderNotFoundPage());
    if (slug !== company.slug) return res.redirect(301, `/companies/${company.slug}`);
    const jobs = index.filter((job) => seo.slugify(job.company, 60) === company.slug);
    const html = seo.renderListingPage({
      path: `/companies/${company.slug}`,
      h1: `${company.name} jobs`,
      title: `${company.name} Jobs — ${jobs.length} Open Roles | Goojob`,
      intro: `Open roles at ${company.name}. Every Apply link goes straight to ${company.name}'s own posting.`,
      jobs,
      total: jobs.length,
      searchHref: seo.searchHref({ q: company.name }),
      related: [{ title: "Browse by role", links: seo.categoryLinks() }],
    });
    sendHtml(res, 200, html);
  } catch (err) {
    fail(res, err, "company");
  }
});

// ─── /jobs/<category> or /jobs/<slug>-<uuid> ─────────────────
router.get("/jobs/:slug", async (req, res) => {
  const slug = String(req.params.slug);
  const category = seo.CATEGORIES[slug];
  if (category) {
    try {
      const index = await getSeoIndex();
      const { jobs, total } = seo.selectJobs(index, { q: category.q });
      const html = seo.renderListingPage({
        path: `/jobs/${slug}`,
        h1: category.h1,
        title: category.title,
        intro: category.intro,
        jobs,
        total,
        searchHref: seo.searchHref({ q: category.q }),
        related: [
          { title: "Browse by role", links: seo.categoryLinks(slug) },
          { title: "Browse by location", links: seo.placeLinks(null, seo.placeCounts(index)) },
        ],
      });
      return sendHtml(res, 200, html);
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
    try {
      const index = await getSeoIndex();
      related = index
        .filter((other) => other.company === job.company && other.id !== job.id)
        .slice(0, 5);
    } catch {
      // the page still works without related jobs
    }
    sendHtml(res, 200, seo.renderJobPage(job, { related }));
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
