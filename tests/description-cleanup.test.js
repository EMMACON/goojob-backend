const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const http = require("../services/http-client");
const { cleanDescription, normalizeJob } = require("../services/normalize");
const seo = require("../services/seo");
const db = require("../services/db");

const toastStored =
  "p Toast creates technology to help restaurants and local businesses succeed in a digital world, helping business owners operate, increase sales, engage customers, and keep employees happy. /p h4 The Role /h4 p If you are a Toast Supplier Quality Engineer, then, you have a critical position ensuring Toast devices meet the product and process standards established by the Voice of the Customer.";
const toastClean =
  "Toast creates technology to help restaurants and local businesses succeed in a digital world, helping business owners operate, increase sales, engage customers, and keep employees happy. The Role If you are a Toast Supplier Quality Engineer, then, you have a critical position ensuring Toast devices meet the product and process standards established by the Voice of the Customer.";

function job(description = toastStored) {
  return {
    id: "6adc9477-e4b2-4e99-9f89-5f738c1949a5",
    external_id: "greenhouse_toast_8433890",
    title: "Supplier Quality Engineer",
    company: "Toast",
    location: "London, United Kingdom",
    remote: false,
    type: "",
    description,
    apply_url: "https://careers.toasttab.com/jobs?gh_jid=8433890",
    source: "greenhouse",
    posted_at: new Date().toISOString(),
  };
}

test("stored Greenhouse descriptions lose leftover tags, attributes and entities", () => {
  const cases = [
    [toastStored, toastClean],
    [
      "h2 Who we are /h2 h3 About Stripe /h3 p span style= font-weight: 400; Stripe is a financial infrastructure platform for businesses. /span /p",
      "Who we are About Stripe Stripe is a financial infrastructure platform for businesses.",
    ],
    [
      "div class= careers-listing-details__body h2 class= hds-heading careers-listing-details__body-title hds-heading--sm Who we are /h2 div class= hds-text careers-listing-details__body-content hds-text--md hds-text--soft article h3 About Stripe /h3 p Stripe is a financial infrastructure platform.",
      "Who we are About Stripe Stripe is a financial infrastructure platform.",
    ],
    [
      "h3 strong Senior Software Engineer, Backend — Toast International /strong /h3 p strong Location: /strong Toronto, ON / Canada Hybrid (Ontario) br br br /p p strong Who We Are /strong /p",
      "Senior Software Engineer, Backend — Toast International Location: Toronto, ON / Canada Hybrid (Ontario) Who We Are",
    ],
    [
      "p nbsp; /p h3 data-path-to-node= 17 Senior Regulatory Affairs Specialist /h3 p id= p-rc_b8fe4f270e68d0b1-250 data-path-to-node= 18 span class= data-path-to-node= 18,0 strong data-path-to-node= 18,0 data-index-in-node= 0 About the Role /strong",
      "Senior Regulatory Affairs Specialist About the Role",
    ],
    [
      "p data-pm-slice= 1 1 [] SLSQ327R430 /p p Candidates are encouraged to apply /p ul li Remote - Dallas /li li Remote - Austin nbsp; /li /ul",
      "SLSQ327R430 Candidates are encouraged to apply Remote - Dallas Remote - Austin",
    ],
    [
      "div class= description__about h3 span style= color: rgb(241, 196, 15); font-size: 12pt; font-family: helvetica, arial, sans-serif; Nossa área de SECOPS /span /h3 /div div span style= font-size: 10pt; Trabalhamos em equipe com foco em faturas. /span /div",
      "Nossa área de SECOPS Trabalhamos em equipe com foco em faturas.",
    ],
    [
      "p The Catering amp; Events team owns this platform. nbsp;Toast works with a partner. /p",
      "The Catering & Events team owns this platform. Toast works with a partner.",
    ],
    [
      "p Join a href= https://stripe.com/en-sg/customers target= _blank our customers /a today. /p",
      "Join our customers today.",
    ],
    ["h2 Who we are /h2 h3 About the team /h", "Who we are About the team"],
    ["h2 Who we are /h2 div div class", "Who we are"],
    ["p Toast creates technology to help restaurants succeed.", "Toast creates technology to help restaurants succeed."],
  ];
  for (const [input, expected] of cases) {
    const actual = cleanDescription(input);
    assert.equal(actual, expected, input);
    assert.equal(cleanDescription(actual), actual, "cleaning twice should not change the result");
  }
});

test("legitimate words, abbreviations, paths and comparisons stay unchanged", () => {
  const cases = [
    "a great opportunity for a developer who works with a team. I will help you grow.",
    "I am looking for a designer. We use vitamin b and vitamin p terminology.",
    "p < 0.05 is required for statistical significance.",
    "p-values, p is a probability, and b is a coefficient.",
    "a / b testing and A/B tests help us choose between plan a and plan b.",
    "Work with HTML, CSS, div elements, span elements and a strong team.",
    "span multiple time zones and work with engineers in the U.S. and EMEA.",
    "font and color choices are part of this design role.",
    "hr managers and li coordinators support the team.",
    "He/she will visit https://example.com/p/div and use the /api/jobs endpoint.",
    "Read our article about code, pre-sales and the main product.",
    "Você trabalhará em equipe, com foco em faturas e em todas as etapas.",
    "R & D team: build systems where x = 2 and class = engineering.",
    "We offer 24/7 support, B2B and B2C products, and full/part-time roles.",
    "strong communication skills are required.",
    "Learn statistical notation; i and b are indices, and u is a unit.",
  ];
  for (const input of cases) assert.equal(cleanDescription(input), input);

  assert.equal(
    cleanDescription("Salary &lt; 50000 and experience &gt; 5 years."),
    "Salary < 50000 and experience > 5 years."
  );
  assert.equal(
    cleanDescription("p We need a strong engineer. I work with b teams, using a / b tests. /p p em Foco em pessoas /em /p"),
    "We need a strong engineer. I work with b teams, using a / b tests. Foco em pessoas"
  );
});

test("escaped and nested HTML is decoded and removed before truncation", () => {
  assert.equal(cleanDescription("<p>Build <b>things</b></p>"), "Build things");
  assert.equal(
    cleanDescription("&lt;p&gt;Toast creates technology.&lt;/p&gt;&lt;h2&gt;Who we are&lt;/h2&gt;"),
    "Toast creates technology. Who we are"
  );
  assert.equal(
    cleanDescription("&amp;lt;p&amp;gt;R&amp;amp;D &amp;amp; Engineering&amp;lt;/p&amp;gt;"),
    "R&D & Engineering"
  );
  assert.equal(
    cleanDescription("&#60;p&#62;People&amp;nbsp;first&#60;/p&#62;&lt;p&gt;We&amp;rsquo;re hiring&lt;/p&gt;"),
    "People first We’re hiring"
  );
  assert.equal(cleanDescription("&lt;script&gt;bad()&lt;/script&gt;&lt;p&gt;Safe text&lt;/p&gt;"), "Safe text");
  assert.equal(cleanDescription(null), "");
  assert.equal(cleanDescription('<div class="long-wrapper"><p>Readable content</p></div>', 16), "Readable content");
});

test("Greenhouse crawler and database writes produce clean descriptions", async (t) => {
  const content =
    "&lt;p&gt;Toast creates technology.&amp;nbsp;&lt;/p&gt;\n&lt;h2 class=&quot;intro&quot;&gt;Who we are&lt;/h2&gt;&lt;p&gt;Join Food &amp;amp; Beverage teams.&lt;/p&gt;" +
    "&lt;p&gt;" + "More useful detail. ".repeat(50) + "&lt;/p&gt;";
  t.mock.method(http, "getOk", async () => ({
    status: 200,
    data: { jobs: [{ id: 8433890, title: "Supplier Quality Engineer", company_name: "Toast", content, absolute_url: "https://careers.toasttab.com/jobs?gh_jid=8433890", location: { name: "Taipei" } }] },
  }));
  const { crawlGreenhouseBoard } = require("../crawlers/greenhouse");
  const result = await crawlGreenhouseBoard("toast");
  const description = result.jobs[0].description;
  assert.ok(description.startsWith("Toast creates technology. Who we are Join Food & Beverage teams."), description);
  assert.ok(description.length <= 600);
  assert.doesNotMatch(description, /<\/?(?:p|h2|div)\b|&lt;|&gt;|(?:^|\s)\/(?:p|h2)(?:\s|$)/);

  const writes = [];
  t.mock.method(axios, "post", async (url, rows) => {
    writes.push(...rows);
    return { data: [] };
  });
  await db.upsertJobs([
    { ...result.jobs[0], description: "&lt;p&gt;Imported through another source&lt;/p&gt;" },
    job(toastStored),
  ]);
  assert.equal(writes[0].description, "Imported through another source");
  assert.equal(writes[1].description, toastClean);
});

test("reading stored jobs returns clean descriptions without writing to the database", async (t) => {
  const stored = job();
  t.mock.method(axios, "get", async () => ({ data: [stored], headers: {} }));
  const write = t.mock.method(axios, "post", async () => {
    throw new Error("Reading must not write to the database");
  });

  assert.equal((await db.getJobById(stored.id)).description, toastClean);
  assert.equal((await db.getFeaturedJobs())[0].description, toastClean);
  assert.equal((await db.getRecentJobs()).jobs[0].description, toastClean);
  const search = await db.searchJobs({ query: "Toast" });
  assert.equal(search.jobs[0].description, toastClean);
  assert.equal(stored.description, toastStored);
  assert.equal(write.mock.callCount(), 0);
  assert.equal(normalizeJob(stored).description, toastClean);
});

test("job page body, meta descriptions and JobPosting JSON-LD are clean", () => {
  const stored = job();
  const html = seo.renderJobPage(stored);
  const body = html.match(/<div class="job-desc">([\s\S]*?)<\/div>/)[1];
  assert.equal(body, toastClean);

  for (const attr of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
    const meta = html.match(new RegExp('<meta ' + attr + ' content="([^"]*)"'));
    assert.ok(meta, attr);
    assert.match(meta[1], /^Supplier Quality Engineer at Toast in London, United Kingdom\. Toast creates technology/);
    assert.doesNotMatch(meta[1], /\/p|\/h4|\bh4\b/);
  }

  assert.equal(seo.jobPostingSchema(stored).description, "<p>" + toastClean + "</p>");
  assert.equal(
    seo.jobPostingSchema(job("&lt;p&gt;Encoded job text&lt;/p&gt;")).description,
    "<p>Encoded job text</p>"
  );

  const unsafe = seo.renderJobPage(job("&amp;lt;img src=x onerror=alert(1)&amp;gt;&lt;p&gt;Safe&lt;/p&gt;"));
  assert.ok(!unsafe.includes("<img src=x"));
});
