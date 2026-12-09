const test = require("node:test");
const assert = require("node:assert/strict");
const { config, parseFeed, matchSponsored, refreshFeed } = require("../services/sponsored");

const XML = `<?xml version="1.0"?>
<source>
  <job>
    <referencenumber>a1</referencenumber>
    <title><![CDATA[Senior React Developer]]></title>
    <company>Acme</company>
    <city>Austin</city><state>TX</state><country>US</country>
    <url><![CDATA[https://partner.example.com/click?j=a1&pub=goojob]]></url>
    <description><![CDATA[<p>Build <b>things</b></p>]]></description>
  </job>
  <job>
    <title>Remote Accountant</title>
    <company>Ledger Co</company>
    <location>Remote</location>
    <url>https://partner.example.com/click?j=b2</url>
  </job>
  <job>
    <title>No link here</title>
    <url>javascript:alert(1)</url>
  </job>
</source>`;

test("sponsored jobs are off unless enabled with a feed URL", () => {
  assert.equal(config({}).enabled, false);
  assert.equal(config({ SPONSORED_ENABLED: "true" }).enabled, false);
  assert.equal(config({ SPONSORED_ENABLED: "true", SPONSORED_FEED_URL: "https://x.test/f.xml" }).enabled, true);
  assert.equal(config({ SPONSORED_LIMIT: "50" }).limit, 5);
});

test("XML feeds parse, keep the tracking link as-is, and drop bad links", () => {
  const jobs = parseFeed(XML, "talroo");
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].url, "https://partner.example.com/click?j=a1&pub=goojob");
  assert.equal(jobs[0].location, "Austin, TX, US");
  assert.equal(jobs[0].description, "Build things");
  assert.equal(jobs[0].sponsored, true);
  assert.equal(jobs[0].id, "sponsored_talroo_a1");
  assert.equal(jobs[1].remote, true);
});

test("JSON feeds parse too", () => {
  const jobs = parseFeed(JSON.stringify({ jobs: [{ Title: "Nurse", Company: "Care", URL: "https://p.test/c/1" }] }), "lensa");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].company, "Care");
});

test("matching needs every job word in the title and respects filters", () => {
  const jobs = parseFeed(XML, "talroo");
  assert.equal(matchSponsored({ keywords: ["react", "developer"] }, { jobs, limit: 3 }).length, 1);
  assert.equal(matchSponsored({ keywords: ["react", "designer"] }, { jobs, limit: 3 }).length, 0);
  assert.equal(matchSponsored({ keywords: ["accountant"], remote: true }, { jobs, limit: 3 }).length, 1);
  assert.equal(matchSponsored({ keywords: ["accountant"], remote: false }, { jobs, limit: 3 }).length, 0);
  assert.equal(matchSponsored({ keywords: ["react"], location: "Accra" }, { jobs, limit: 3 }).length, 0);
  assert.equal(matchSponsored({ keywords: [] }, { jobs, limit: 3 }).length, 0);
});

test("a failed feed download keeps the site working", async () => {
  const env = { SPONSORED_ENABLED: "true", SPONSORED_FEED_URL: "https://x.test/f.xml" };
  const result = await refreshFeed({ env, fetch: async () => { throw new Error("boom"); } });
  assert.equal(result.error, "boom");
});
