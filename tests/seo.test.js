const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const path = require("path");
const express = require("express");
const seo = require("../services/seo");
const { pickJobs, signJwt } = require("../services/indexing");

const NOW = Date.now();
const ID = "3f2b8c1a-1111-4a2b-9c3d-123456789abc";

function job(partial = {}) {
  return {
    id: ID,
    title: "Senior Backend Engineer",
    company: "Stripe",
    location: "London, United Kingdom",
    remote: false,
    type: "Full-time",
    description: "Build payment APIs used by millions.",
    apply_url: "https://boards.greenhouse.io/stripe/jobs/123",
    posted_at: new Date(NOW - 2 * 86400000).toISOString(),
    ...partial,
  };
}

function ldBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

test("job URLs are readable, stable and round-trip to the id", () => {
  assert.equal(seo.slugify("Café & Bar — Ünïcode!"), "cafe-and-bar-unicode");
  const p = seo.jobPath(job());
  assert.equal(p, `/jobs/senior-backend-engineer-stripe-${ID}`);
  assert.equal(seo.jobIdFromSlug(p.slice(6)), ID);
  assert.equal(seo.jobIdFromSlug("engineering"), null);
  assert.equal(seo.jobPath(job({ title: "!!!", company: "" })), `/jobs/${ID}`);
});

test("similar job cards put Apply under the title and still open the employer site", () => {
  const html = seo.renderJobPage(
    job({
      title: "Sales Consultant – Fokus Private Krankenversicherung (m/w/d)",
      company: "Clark Germany GmbH",
      remote: true,
      location: "",
    }),
    {
      similar: [
        job({
          id: "319584cf-f04c-416c-9b09-a0f4a4565e1d",
          title: "Sales Consultant – Fokus Private Krankenversicherung (m/w/d)",
          company: "Clark Germany GmbH",
          remote: true,
          location: "",
          apply_url: "https://clark.jobs.personio.de/job/2938175",
        }),
      ],
    }
  );
  assert.match(html, /\.latest-card\{[^}]*flex-direction:column/);
  assert.equal(/\.latest-apply\{[^}]*flex-shrink:0/.test(html), false);
  assert.match(html, /\.latest-apply\{[^}]*max-width:100%/);
  assert.match(html, /\.apply-big\{[^}]*max-width:100%/);
  assert.ok(html.includes('href="https://clark.jobs.personio.de/job/2938175"'));
  assert.ok(html.includes("Apply on Clark Germany GmbH's site"));
  assert.ok(html.includes("Sales Consultant – Fokus Private Krankenversicherung (m/w/d)"));
});

test("job page has one h1, canonical, direct Apply link and valid JobPosting", () => {
  const html = seo.renderJobPage(job());
  assert.equal(html.match(/<h1\b/g).length, 1);
  assert.ok(html.includes(`<link rel="canonical" href="https://www.goojob.io/jobs/senior-backend-engineer-stripe-${ID}" />`));
  assert.ok(html.includes('<meta name="google-site-verification" content="BKYqMyh3-O3IZlsIpA8CF4z8tSMgYmYdBW2cPzC1q80" />'));
  assert.ok(html.includes("AW-18593450469"));
  assert.ok(html.includes('href="https://boards.greenhouse.io/stripe/jobs/123"'));
  assert.ok(!html.includes('name="robots"'));
  const [posting, crumbs] = ldBlocks(html);
  assert.equal(posting["@type"], "JobPosting");
  assert.equal(posting.title, "Senior Backend Engineer");
  assert.equal(posting.hiringOrganization.name, "Stripe");
  assert.equal(posting.employmentType, "FULL_TIME");
  assert.equal(posting.jobLocation.address.addressLocality, "London");
  assert.equal(posting.jobLocation.address.addressCountry, "GB");
  assert.equal(posting.jobLocation.address.streetAddress, undefined);
  assert.equal(posting.jobLocation.address.postalCode, undefined);
  assert.equal(posting.baseSalary, undefined);
  assert.ok(posting.datePosted && posting.validThrough > posting.datePosted);
  assert.equal(posting.directApply, undefined, "Apply happens on the employer site, so directApply must not be claimed");
  assert.equal(crumbs["@type"], "BreadcrumbList");
});

test("remote jobs get a country or region, or no JobPosting at all", () => {
  assert.equal(seo.jobPostingSchema(job({ remote: true, location: "Remote" })), null);
  assert.equal(seo.jobPostingSchema(job({ remote: true, location: "Remote", description: "This role is based in France." })), null);
  const bare = seo.renderJobPage(job({ remote: true, location: "Remote" }));
  assert.equal(bare.includes("JobPosting"), false);
  assert.equal(bare.includes("noindex"), false);
  assert.match(bare, /<h1>/);
  assert.equal(bare.match(/<h1\b/g).length, 1);

  const uk = seo.jobPostingSchema(job({ remote: true, location: "Remote, United Kingdom" }));
  assert.equal(uk.jobLocationType, "TELECOMMUTE");
  assert.equal(uk.applicantLocationRequirements.name, "United Kingdom");
  assert.equal(uk.jobLocation, undefined);
  const london = seo.jobPostingSchema(job({ remote: true, location: "London, United Kingdom" }));
  assert.equal(london.jobLocation.address.addressLocality, "London");
  assert.equal(london.jobLocation.address.addressCountry, "GB");
  assert.equal(london.applicantLocationRequirements.name, "United Kingdom");
  const california = seo.jobPostingSchema(job({ remote: true, location: "Remote, California" }));
  assert.deepEqual(california.applicantLocationRequirements, { "@type": "Country", name: "United States" });
  assert.equal(california.jobLocation, undefined);
  const arizona = seo.jobPostingSchema(job({ remote: true, company: "Banner Health", location: "Remote Arizona" }));
  assert.deepEqual(arizona.applicantLocationRequirements, { "@type": "Country", name: "United States" });
  assert.equal(JSON.stringify(arizona).includes("AdministrativeArea"), false);
  assert.equal(arizona.jobLocation, undefined);
  const cityOnly = seo.jobPostingSchema(job({ remote: true, location: "Remote, London" }));
  assert.equal(cityOnly.applicantLocationRequirements["@type"], "Country");
  assert.equal(cityOnly.applicantLocationRequirements.name, "United Kingdom");
  assert.equal(cityOnly.jobLocation.address.addressLocality, "London");
  for (const location of ["Remote-US", "Remote - USA", "US Remote", "United States - Remote", "United States (Remote)"]) {
    const posting = seo.jobPostingSchema(job({ remote: true, location }));
    const reqs = [].concat(posting.applicantLocationRequirements);
    assert.ok(reqs.some((item) => item["@type"] === "Country" && item.name === "United States"), location);
  }
  const both = seo.jobPostingSchema(job({ remote: true, location: "Remote, United States, Canada" }));
  assert.deepEqual(both.applicantLocationRequirements.map((item) => item["@type"]), ["Country", "Country"]);
  assert.deepEqual(both.applicantLocationRequirements.map((item) => item.name).sort(), ["Canada", "United States"]);
  for (const location of ["LATAM", "EMEA", "Europe", "Remote - APAC"]) {
    const posting = seo.jobPostingSchema(job({ remote: true, location }));
    assert.equal(posting, null, location);
    const html = seo.renderJobPage(job({ remote: true, location }));
    assert.equal(html.includes("JobPosting"), false, location);
    assert.equal(html.includes("noindex"), false, location);
    assert.match(html, /<h1>/);
  }
  const hybrid = seo.jobPostingSchema(job({ remote: true, location: "New York, NY or Remote" }));
  assert.equal(hybrid.jobLocation.address.addressLocality, "New York");
  assert.ok([].concat(hybrid.applicantLocationRequirements).some((item) => item.name === "United States"));
});

test("importers keep a remote job's country", () => {
  const { greenhouseLocation } = require("../crawlers/greenhouse");
  const { workableLocation } = require("../crawlers/workable");
  assert.equal(
    greenhouseLocation({
      location: { name: "Remote" },
      offices: [{ name: "US Remote", location: "United States" }],
    }),
    "Remote, United States"
  );
  assert.equal(
    workableLocation({
      remote: true,
      locations: [{ country: "Canada", region: "Ontario" }, { country: "United States" }],
    }),
    "Ontario, Canada, United States"
  );
});

test("on-site jobs keep a Place even when the city is not known", () => {
  const campus = seo.jobPostingSchema(job({
    company: "Cleveland Clinic",
    location: "Cleveland Clinic Main Campus",
    remote: false,
  }));
  assert.equal(campus.jobLocation["@type"], "Place");
  assert.equal(campus.jobLocation.name, "Cleveland Clinic Main Campus");
  assert.equal(campus.jobLocation.address["@type"], "PostalAddress");
  assert.equal(campus.jobLocation.address.streetAddress, "Cleveland Clinic Main Campus");
  assert.equal(campus.jobLocation.address.addressLocality, undefined);
  assert.equal(campus.jobLocation.address.addressCountry, undefined);

  const weston = seo.jobPostingSchema(job({ company: "Cleveland Clinic", location: "Florida Weston Hospital" }));
  assert.equal(weston.jobLocation.address.addressLocality, undefined);
  assert.equal(weston.jobLocation.address.addressRegion, "FL");
  assert.equal(weston.jobLocation.address.addressCountry, "US");
  assert.equal(weston.jobLocation.address.streetAddress, "Florida Weston Hospital");

  const banner = seo.jobPostingSchema(job({ company: "Banner Health", location: "BUMC Phoenix (1111 E McDowell Rd)" }));
  assert.equal(banner.jobLocation.address.addressLocality, "Phoenix");
  assert.equal(banner.jobLocation.address.streetAddress, "1111 E McDowell Rd");
  assert.equal(banner.jobLocation.address.addressCountry, "US");
  assert.equal(banner.jobLocation.name, "BUMC Phoenix (1111 E McDowell Rd)");

  const country = seo.jobPostingSchema(job({ location: "United States", remote: false }));
  assert.equal(country.jobLocation.address.addressCountry, "US");
  assert.equal(country.jobLocation.address.streetAddress, undefined);
  assert.equal(country.jobLocation.address.addressLocality, undefined);
});

test("hostile job text cannot break out of HTML or JSON-LD", () => {
  const html = seo.renderJobPage(
    job({
      title: `<img src=x onerror=alert(1)>`,
      company: `"><script>alert(1)</script>`,
      description: `</script><script>alert(2)</script>`,
      apply_url: "javascript:alert(3)",
    })
  );
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes("javascript:alert"));
  for (const block of ldBlocks(html)) assert.ok(block["@type"]);
});

test("landing pages rank the in-memory index with the search matcher", () => {
  const index = [
    job({ id: "a", title: "Software Engineer" }),
    job({ id: "b", title: "Account Executive", company: "Acme" }),
    job({ id: "c", title: "Product Designer", remote: true, location: "Remote" }),
    job({ id: "d", title: "Nurse", company: "Korle Bu", location: "Accra, Ghana" }),
  ];
  assert.deepEqual(seo.selectJobs(index, { q: "engineer" }).jobs.map((j) => j.id), ["a"]);
  assert.deepEqual(seo.selectJobs(index, { remote: true }).jobs.map((j) => j.id), ["c"]);
  assert.deepEqual(seo.selectJobs(index, { location: "Accra" }).jobs.map((j) => j.id), ["d"]);
  assert.equal(seo.placeCounts(index).get("accra"), 1);
  assert.equal(seo.placeCounts(index).get("ghana"), 1);
});

test("place counts agree with matchesPlace and finish on a large index", () => {
  const { matchesPlace } = require("../services/places");
  const locations = [
    "Accra, Ghana",
    "Accra",
    "Lagos, Nigeria",
    "Remote, Worldwide",
    "London, United Kingdom",
    "Austin, TX, US",
    "New York, NY",
    "Paris, France",
    "Berlin, Germany",
    "Dubai",
    "",
  ];
  const index = locations.map((location, i) => ({ id: String(i), location }));
  const counts = seo.placeCounts(index);
  for (const [slug, place] of Object.entries(seo.PLACES)) {
    const expected = index.filter((job) => matchesPlace(job.location, place.name)).length;
    assert.equal(counts.get(slug), expected, `${slug} (${place.name})`);
  }
  const big = Array.from({ length: 20000 }, (_, i) => ({ location: locations[i % locations.length] }));
  const start = Date.now();
  seo.placeCounts(big);
  seo.placeCounts(big);
  assert.ok(Date.now() - start < 1000);
});

test("warm caches counts, companies, and searches, and the search memo stays bounded", () => {
  const index = [
    job({ id: "a", title: "Software Engineer", company: "Acme", location: "Accra, Ghana", remote: false }),
    job({ id: "b", title: "Nurse", company: "Korle Bu", location: "Accra, Ghana", remote: true }),
    job({ id: "c", title: "Designer", company: "Acme", location: "Paris, France", remote: false }),
  ];
  seo.warm(index);
  const counts = seo.placeCounts(index);
  assert.equal(seo.placeCounts(index), counts);
  const companies = seo.companiesFrom(index);
  assert.equal(seo.companiesFrom(index), companies);
  assert.equal(companies.get("acme").count, 2);
  const remote = seo.selectJobs(index, { remote: true });
  assert.equal(seo.selectJobs(index, { remote: true }), remote);
  assert.deepEqual(remote.jobs.map((row) => row.id), ["b"]);
  const all = seo.selectJobs(index, {});
  const onsite = seo.selectJobs(index, { remote: false });
  assert.notEqual(all, onsite);
  assert.deepEqual(onsite.jobs.map((row) => row.id).sort(), ["a", "c"]);

  const first = seo.selectJobs(index, { q: "role0" });
  first.marker = "kept";
  for (let i = 1; i < 80; i += 1) seo.selectJobs(index, { q: `role${i}` });
  const again = seo.selectJobs(index, { q: "role0" });
  assert.equal(again.marker, undefined);
  const cold = seo.selectJobs(index.map((row) => ({ ...row })), { q: "role0" });
  assert.deepEqual(again.jobs.map((row) => row.id), cold.jobs.map((row) => row.id));

  const other = [job({ id: "z", title: "Designer", company: "Other", location: "Paris, France" })];
  assert.notEqual(seo.placeCounts(other), counts);
});

test("empty landing page is noindex; full one is indexable with ItemList", () => {
  const empty = seo.renderListingPage({ path: "/jobs/in/accra", h1: "Jobs in Accra", title: "t", intro: "i", jobs: [], total: 0 });
  assert.ok(empty.includes('content="noindex, follow"'));
  const full = seo.renderListingPage({ path: "/remote-jobs", h1: "Remote jobs", title: "t", intro: "i", jobs: [job()], total: 1 });
  assert.ok(!full.includes("noindex"));
  assert.ok(full.includes(`href="${seo.jobPath(job())}"`), "cards link to the Goojob job page");
  assert.equal(ldBlocks(full)[0]["@type"], "ItemList");
});

test("sitemaps list job, landing, company and static pages; no search URL", () => {
  const index = [job(), job({ id: "4a2b8c1a-1111-4a2b-9c3d-123456789abc", title: "Nurse", company: "Korle Bu", location: "Accra, Ghana" })];
  const root = seo.sitemapIndex(index);
  for (const name of ["pages", "landing", "companies", "jobs-1"]) {
    assert.ok(root.includes(`https://www.goojob.io/sitemaps/${name}.xml`));
  }
  assert.ok(!seo.sitemapFile("pages", index).includes("/search"));
  const jobs = seo.sitemapFile("jobs-1", index);
  assert.ok(jobs.includes(`https://www.goojob.io${seo.jobPath(index[0])}`));
  assert.ok(seo.sitemapFile("landing", index).includes("/jobs/in/accra"));
  assert.ok(seo.sitemapFile("landing", index).includes("/jobs/engineering"));
  assert.ok(!seo.sitemapFile("landing", index).includes("/jobs/in/berlin"));
  assert.ok(seo.sitemapFile("companies", index).includes("/companies/korle-bu"));
  assert.equal(seo.sitemapFile("jobs-2", index), null);
  assert.equal(seo.sitemapFile("nope", index), null);
});

test("listing pages paginate with crawlable links and a self canonical", () => {
  const many = Array.from({ length: 51 }, (_, i) => job({
    id: `3f2b8c1a-1111-4a2b-9c3d-${String(i).padStart(12, "0")}`,
    title: `Engineer ${i}`,
    company: "Acme",
  }));
  const page2 = seo.renderListingPage({
    path: "/jobs/engineering",
    h1: "Engineering jobs",
    title: "Engineering Jobs — Apply Direct on the Company Site | Goojob",
    intro: "Software roles.",
    jobs: many,
    total: many.length,
    page: 2,
  });
  assert.ok(page2.includes('rel="canonical" href="https://www.goojob.io/jobs/engineering/page/2"'));
  assert.ok(page2.includes("<h1>Engineering jobs — page 2</h1>"));
  assert.ok(page2.includes("Page 2</title>"));
  assert.ok(page2.includes(seo.jobPath(many[50])));
  assert.ok(!page2.includes(seo.jobPath(many[0])));
  assert.ok(page2.includes('rel="prev" href="/jobs/engineering"'));
  assert.ok(page2.includes('href="https://boards.greenhouse.io/stripe/jobs/123"'));
  const page1 = seo.renderListingPage({
    path: "/jobs/engineering",
    h1: "Engineering jobs",
    title: "Engineering Jobs — Apply Direct on the Company Site | Goojob",
    intro: "Software roles.",
    jobs: many,
    total: many.length,
    page: 1,
  });
  assert.ok(page1.includes('rel="canonical" href="https://www.goojob.io/jobs/engineering"'));
  assert.ok(page1.includes('href="/jobs/engineering/page/2"'));
  assert.equal(seo.renderListingPage({
    path: "/jobs/engineering",
    h1: "Engineering jobs",
    title: "t",
    intro: "i",
    jobs: many,
    total: many.length,
    page: 3,
  }), null);
});

test("sitemap lastmod follows posting dates and drops expired jobs", () => {
  const fresh = job({ posted_at: "2026-11-01T12:00:00.000Z" });
  const stale = job({
    id: "5a2b8c1a-1111-4a2b-9c3d-123456789abc",
    title: "Old Role",
    company: "Old Co",
    posted_at: "2020-01-01T00:00:00.000Z",
  });
  const xml = seo.sitemapFile("jobs-1", [fresh, stale]);
  assert.ok(xml.includes(seo.jobPath(fresh)));
  assert.ok(xml.includes("<lastmod>2026-11-01</lastmod>"));
  assert.ok(!xml.includes(stale.id));
  const indexXml = seo.sitemapIndex([fresh, stale]);
  assert.match(indexXml, /sitemaps\/jobs-1\.xml<\/loc><lastmod>2026-11-01<\/lastmod>/);
  assert.ok(!indexXml.includes(`<lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>`));
  const schema = seo.jobPostingSchema(fresh);
  assert.equal(schema.validThrough.slice(0, 10), "2026-12-16");
  const html = seo.renderJobPage(fresh, {
    similar: [job({ id: "6a2b8c1a-1111-4a2b-9c3d-123456789abc", title: "Nurse", company: "Other" })],
  });
  assert.ok(html.includes(">Similar jobs<"));
  assert.ok(html.includes('href="/jobs/engineering"'));
  assert.ok(!html.includes("utm_"));
});

test("indexing API: picks only unsent jobs within quota and signs a JWT", () => {
  const index = [{ id: "1" }, { id: "2" }, { id: "3" }];
  assert.deepEqual(pickJobs(index, { limit: 2, alreadySent: new Set(["1"]), usedToday: 0 }).map((j) => j.id), ["2", "3"]);
  assert.deepEqual(pickJobs(index, { limit: 2, alreadySent: new Set(), usedToday: 2 }), []);
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const jwt = signJwt({ email: "svc@x.iam.gserviceaccount.com", key: pem });
  const [h, c, s] = jwt.split(".");
  const ok = crypto.createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"));
  assert.ok(ok);
  assert.equal(JSON.parse(Buffer.from(c, "base64url")).scope, "https://www.googleapis.com/auth/indexing");
});

// ─── Routes, with the database stubbed ────────────────────────
async function withApp(dbStub, fn) {
  const dbPath = path.resolve(__dirname, "../services/db.js");
  const routePath = path.resolve(__dirname, "../routes/seo.js");
  const saved = require.cache[dbPath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: dbStub };
  delete require.cache[routePath];
  const app = express();
  app.use(require(routePath));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    server.close();
    delete require.cache[routePath];
    if (saved) require.cache[dbPath] = saved;
    else delete require.cache[dbPath];
  }
}

test("routes: 200 job page, 301 to canonical slug, 410 for removed or stale jobs", async () => {
  const fresh = job();
  const stale = job({ id: "5a2b8c1a-1111-4a2b-9c3d-123456789abc", posted_at: new Date(NOW - 90 * 86400000).toISOString() });
  await withApp(
    {
      getJobById: async (id) => (id === fresh.id ? fresh : id === stale.id ? stale : null),
      getSeoIndex: async () => [fresh],
    },
    async (base) => {
      let res = await fetch(`${base}${seo.jobPath(fresh)}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("cache-control"), /s-maxage/);
      assert.ok((await res.text()).includes("JobPosting"));

      res = await fetch(`${base}/jobs/old-title-${fresh.id}`, { redirect: "manual" });
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), seo.jobPath(fresh));

      res = await fetch(`${base}/jobs/x-${stale.id}`);
      assert.equal(res.status, 410);
      assert.equal(res.headers.get("x-robots-tag"), "noindex, follow");

      res = await fetch(`${base}/jobs/x-6a2b8c1a-1111-4a2b-9c3d-123456789abc`);
      assert.equal(res.status, 410);

      res = await fetch(`${base}/jobs/not-a-thing`);
      assert.equal(res.status, 404);

      for (const p of ["/jobs/engineering", "/remote-jobs", "/jobs/in/london", "/companies/stripe"]) {
        res = await fetch(`${base}${p}`);
        assert.equal(res.status, 200, p);
      }
      res = await fetch(`${base}/companies/nobody`);
      assert.equal(res.status, 404);

      res = await fetch(`${base}/jobs/ENGINEERING`, { redirect: "manual" });
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), "/jobs/engineering");
      res = await fetch(`${base}/jobs/engineering?utm_source=google&utm_medium=organic`, { redirect: "manual" });
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), "/jobs/engineering");
      res = await fetch(`${base}/jobs/engineering/`, { redirect: "manual" });
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), "/jobs/engineering");

      res = await fetch(`${base}/jobs/engineering/page/1`, { redirect: "manual" });
      assert.equal(res.status, 301);
      assert.equal(res.headers.get("location"), "/jobs/engineering");
      res = await fetch(`${base}/jobs/engineering/page/2`);
      assert.equal(res.status, 404);

      res = await fetch(`${base}/sitemap.xml`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type"), /xml/);
      res = await fetch(`${base}/sitemaps/jobs-1.xml`);
      assert.ok((await res.text()).includes(seo.jobPath(fresh)));
    }
  );
});

// ─── SEO Check fixes: title length and unique descriptions ───
const pageTitle = (html) => html.match(/<title>([^<]*)<\/title>/)[1].replace(/&amp;/g, "&").replace(/&#39;/g, "'");
const pageDescription = (html) => html.match(/<meta name="description" content="([^"]*)"/)[1].replace(/&amp;/g, "&").replace(/&#39;/g, "'");

test("job titles stay within 60 characters and keep the job title and company", () => {
  const long = job({
    title: "Certified Patient Care Assistant Progressive Care Unit",
    company: "Banner Health",
    location: "Banner Thunderbird Med Ctr (5555 W Thunderbird Rd)",
  });
  const t = pageTitle(seo.renderJobPage(long));
  assert.ok(t.length <= 60, t);
  assert.ok(t.startsWith("Certified Patient Care Assistant"), t);
  assert.ok(t.includes("Banner Health"), t);

  const medium = job({ title: "RN - Vascular ICU, 8 CST", company: "Carilion Clinic", location: "Roanoke, Virginia" });
  assert.equal(pageTitle(seo.renderJobPage(medium)), "RN - Vascular ICU, 8 CST at Carilion Clinic | Goojob");

  const fits = job({ title: "Head Barista", company: "Marriott", location: "Doha, Qatar" });
  assert.equal(pageTitle(seo.renderJobPage(fits)), "Head Barista at Marriott — Doha, Qatar | Goojob");
});

test("very short job titles are lengthened to at least 30 characters", () => {
  const t = pageTitle(seo.renderJobPage(job({ title: "Hostess", company: "Accor", location: "Sofitel Al Khobar The Corniche Al Khobar Saudi Ara" })));
  assert.ok(t.length >= 30 && t.length <= 60, t);
  assert.ok(t.startsWith("Hostess at Accor"), t);
  const cook = pageTitle(seo.renderJobPage(job({ title: "Cook", company: "", location: "" })));
  assert.ok(cook.length >= 30 && cook.length <= 60, cook);
});

test("jobs whose descriptions start with the same company blurb get different meta descriptions", () => {
  const blurb = "p Toast creates technology to help restaurants and local businesses succeed in a digital world, helping business owners operate, increase sales, engage guests.";
  const a = pageDescription(seo.renderJobPage(job({ title: "Supplier Quality Engineer", company: "Toast", location: "Taipei City, Taiwan", description: blurb })));
  const b = pageDescription(seo.renderJobPage(job({ id: "4a2b8c1a-1111-4a2b-9c3d-123456789abc", title: "Senior Mechanical Engineer", company: "Toast", location: "Taipei City, Taiwan", description: blurb })));
  assert.notEqual(a, b);
  assert.ok(a.startsWith("Supplier Quality Engineer at Toast in Taipei City, Taiwan."), a);
  assert.ok(b.startsWith("Senior Mechanical Engineer at Toast in Taipei City, Taiwan."), b);
  assert.ok(a.length <= 156 && b.length <= 156);
});

test("listing titles stay within 60 characters and paginated pages have unique titles and descriptions", () => {
  const many = Array.from({ length: 120 }, (_, i) => job({
    id: `3f2b8c1a-1111-4a2b-9c3d-${String(i).padStart(12, "0")}`,
    title: `Engineer ${i}`,
  }));
  const render = (title, page) => seo.renderListingPage({ path: "/jobs/engineering", h1: "Engineering jobs", title, intro: "Software roles.", jobs: many, total: many.length, page });
  const base = "Engineering Jobs — Apply Direct on the Company Site | Goojob";
  const titles = [1, 2, 3].map((page) => pageTitle(render(base, page)));
  const descriptions = [1, 2, 3].map((page) => pageDescription(render(base, page)));
  for (const t of titles) assert.ok(t.length <= 60, t);
  assert.equal(new Set(titles).size, 3);
  assert.equal(new Set(descriptions).size, 3);
  assert.ok(titles[1].endsWith("Page 2"), titles[1]);
  assert.ok(descriptions[1].startsWith("Page 2. "), descriptions[1]);
  assert.equal(titles[0], base);

  for (const t of [
    "Jobs in United Arab Emirates — Apply Direct on the Company Site | Goojob",
    "Jobs in United States — Apply Direct on the Company Site | Goojob",
  ]) {
    const out = seo.listingSeoTitle(t, 1);
    assert.ok(out.length <= 60 && out.length >= 30, out);
    assert.ok(out.startsWith(t.split(" — ")[0]), out);
  }
  const remote2 = seo.listingSeoTitle("Remote Jobs — Work From Anywhere, Apply Direct | Goojob", 2);
  assert.ok(remote2.length >= 30 && remote2.length <= 60 && remote2.endsWith("Page 2"), remote2);
  const longCompany = seo.listingSeoTitle("A Very Long Company Name International Holdings Jobs — 12345 Open Roles | Goojob", 12);
  assert.ok(longCompany.length <= 60 && longCompany.endsWith("Page 12"), longCompany);
});

test("job pages keep JobPosting data, canonical, verification tag and GTM", () => {
  const banner = job({ title: "Certified Patient Care Assistant Progressive Care Unit", company: "Banner Health" });
  const html = seo.renderJobPage(banner);
  assert.ok(ldBlocks(html).some((block) => block["@type"] === "JobPosting"));
  assert.ok(html.includes(`rel="canonical" href="https://www.goojob.io${seo.jobPath(banner)}"`));
  assert.ok(html.includes('name="google-site-verification"'));
  assert.ok(html.includes("GTM-TJZLWC74"));
  assert.ok(html.includes("https://boards.greenhouse.io/stripe/jobs/123"));
});
