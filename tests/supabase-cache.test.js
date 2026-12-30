const test = require("node:test");
const assert = require("node:assert/strict");
const axios = require("axios");
const db = require("../services/db");

const MINUTE = 60 * 1000;
let now = Date.now();

function job(n, title = `Toast Engineer ${n}`) {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    external_id: `manual_${n}`,
    title,
    company: `Company ${n}`,
    location: "London, United Kingdom",
    remote: false,
    type: "Full-time",
    description: "Build useful things.",
    apply_url: `https://example.com/careers/${n}`,
    source: "manual",
    posted_at: new Date(now).toISOString(),
  };
}

test("crawler writes preserve cached lists and concurrent reads share one request", async (t) => {
  t.mock.method(Date, "now", () => now);
  let rows = [job(1)];
  const get = t.mock.method(axios, "get", async () => ({ data: rows.map((r) => ({ ...r })), headers: {} }));
  t.mock.method(axios, "post", async (url, written) => ({
    data: String(url).includes("&select=") ? [{ ...job(2), description: undefined }] : "",
    headers: {},
  }));
  t.mock.method(axios, "delete", async () => ({ data: "" }));

  const [a, b] = await Promise.all([db.getRecentJobs(), db.getRecentJobs()]);
  assert.equal(get.mock.callCount(), 1);
  assert.deepEqual(a, b);
  assert.equal(a.jobs[0].id, jobId(1));

  await Promise.all([db.searchJobs({ query: "Toast" }), db.searchJobs({ query: "Toast", page: 2 })]);
  assert.equal(get.mock.callCount(), 2);

  await db.getJobCount();
  assert.equal(get.mock.callCount(), 4);

  rows = [job(2), job(1)];
  await db.upsertJobs([job(2)]);
  now += 4 * MINUTE;
  await db.getRecentJobs();
  await db.searchJobs({ query: "Toast" });
  await db.getJobCount();
  assert.equal(get.mock.callCount(), 4);

  now += 7 * MINUTE;
  const refreshed = await db.getRecentJobs();
  assert.equal(get.mock.callCount(), 5);
  assert.equal(refreshed.jobs.length, 2);

  const index = await db.getSeoIndex();
  assert.equal(index.length, 2);
  assert.equal(get.mock.callCount(), 6);

  await db.deleteJobsByIds([jobId(1)]);
  const afterDelete = await db.getSeoIndex();
  assert.deepEqual(afterDelete.map((r) => r.id), [jobId(2)]);
  assert.deepEqual((await db.getRecentJobs()).jobs.map((r) => r.id), [jobId(2)]);
  assert.equal(get.mock.callCount(), 6);

  now += 5 * 60 * MINUTE;
  assert.equal((await db.getSeoIndex()).length, 1);
  assert.equal(get.mock.callCount(), 6);

  now += 61 * MINUTE;
  await db.getSeoIndex();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(get.mock.callCount(), 7);

  rows = [job(2), job(1)];
  await db.upsertJobs([job(2)], { immediate: true });
  assert.ok((await db.getSeoIndex()).some((r) => r.id === jobId(2)));
  assert.equal(get.mock.callCount(), 7);

  db.invalidateManualDeletion(jobId(1));
  assert.deepEqual((await db.getSeoIndex()).map((r) => r.id), [jobId(2)]);
  assert.equal(get.mock.callCount(), 7);
});

test("failed shared reads can be retried", async (t) => {
  db.invalidateManualDeletion(jobId(99));
  let fail = true;
  t.mock.method(axios, "get", async () => {
    if (fail) throw new Error("temporary failure");
    return { data: [], headers: {} };
  });
  await assert.rejects(db.getRecentJobs(), /temporary failure/);
  fail = false;
  assert.deepEqual((await db.getRecentJobs()).jobs, []);
});

function jobId(n) {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}
