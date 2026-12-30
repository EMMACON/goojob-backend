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

test("landing-page index drops expired jobs in memory", async (t) => {
  t.mock.method(Date, "now", () => now);
  const day = 24 * 60 * MINUTE;
  const expiring = { ...job(3), posted_at: new Date(now - 45 * day + 2 * MINUTE).toISOString() };
  const current = job(4);
  const get = t.mock.method(axios, "get", async () => ({ data: [current, expiring], headers: {} }));

  now += 7 * 60 * MINUTE;
  // Load a fresh index containing an almost-expired job and a current job.
  expiring.posted_at = new Date(now - 45 * day + 2 * MINUTE).toISOString();
  current.posted_at = new Date(now).toISOString();
  await db.getSeoIndex();
  await new Promise((resolve) => setImmediate(resolve));
  const before = await db.getSeoIndex();
  assert.ok(before.some((r) => r.id === expiring.id));
  const calls = get.mock.callCount();

  now += 3 * MINUTE;
  const after = await db.getSeoIndex();
  assert.deepEqual(after.map((r) => r.id), [current.id]);
  assert.equal(get.mock.callCount(), calls);
});

test("admin additions and deletions update cached job lists immediately", async (t) => {
  const express = require("express");
  const previousKey = process.env.ADMIN_KEY;
  process.env.ADMIN_KEY = "local-test-key";
  t.mock.method(Date, "now", () => now);
  t.mock.method(axios, "get", async (url) => {
    const p = new URL(String(url), "http://localhost").searchParams;
    return { data: rowsMatching(p), headers: { "content-range": "0-0/" + dbRows.length } };
  });
  let dbRows = [];
  function rowsMatching(p) {
    return dbRows.filter((r) => {
      if (p.get("id")?.startsWith("eq.") && r.id !== p.get("id").slice(3)) return false;
      if (p.get("external_id")?.startsWith("eq.") && r.external_id !== p.get("external_id").slice(3)) return false;
      return true;
    }).map((r) => ({ ...r }));
  }
  t.mock.method(axios, "post", async (url, body) => {
    dbRows = body.map((r) => ({ ...r, id: jobId(5) }));
    return { data: dbRows.map((r) => ({ ...r })) };
  });
  t.mock.method(axios, "delete", async () => {
    dbRows = [];
    return { data: "" };
  });

  db.invalidateManualDeletion(jobId(4));
  await db.getRecentJobs();
  await db.searchJobs({ query: "Toast" });

  const app = express();
  app.use(express.json());
  app.use("/admin", require("../routes/admin"));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/admin/jobs";
  const headers = { "x-admin-key": "local-test-key", "content-type": "application/json" };
  try {
    const added = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jobs: [{ title: "Toast Engineer", company: "Toast", apply_url: "https://example.com/careers/5" }] }),
    });
    assert.equal(added.status, 200);
    assert.deepEqual((await db.getRecentJobs()).jobs.map((r) => r.id), [jobId(5)]);
    assert.deepEqual((await db.searchJobs({ query: "Toast" })).jobs.map((r) => r.id), [jobId(5)]);
    assert.ok((await db.getSeoIndex()).some((r) => r.id === jobId(5)));
    assert.ok(await db.getJobById(jobId(5)));

    const deleted = await fetch(url + "/" + encodeURIComponent(dbRows[0].external_id), { method: "DELETE", headers });
    assert.equal(deleted.status, 200);
    assert.deepEqual((await db.getRecentJobs()).jobs, []);
    assert.deepEqual((await db.searchJobs({ query: "Toast" })).jobs, []);
    assert.ok(!(await db.getSeoIndex()).some((r) => r.id === jobId(5)));
    assert.equal(await db.getJobById(jobId(5)), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previousKey === undefined) delete process.env.ADMIN_KEY;
    else process.env.ADMIN_KEY = previousKey;
  }
});
