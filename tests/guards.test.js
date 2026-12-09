const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { classifyApplyResponse } = require("../services/apply-link");
const { shouldCountClick } = require("../services/click-log");
const { keysMatch } = require("../services/admin-key");
const { isAllowedOrigin } = require("../services/origins");

test("dead apply links are 404, 410, or a Greenhouse error redirect", () => {
  assert.equal(classifyApplyResponse(404, "https://example.com/jobs/1"), "dead");
  assert.equal(classifyApplyResponse(410, "https://example.com/jobs/1"), "dead");
  assert.equal(classifyApplyResponse(200, "https://boards.greenhouse.io/agibank?error=true"), "dead");
  assert.equal(classifyApplyResponse(200, "https://boards.greenhouse.io/agibank/jobs/123"), "ok");
  assert.equal(classifyApplyResponse(429, "https://example.wd1.myworkdayjobs.com/job/1"), "inconclusive");
  assert.equal(classifyApplyResponse(503, "https://example.com/jobs/1"), "inconclusive");
  assert.equal(classifyApplyResponse(200, "https://example.com/jobs/1"), "ok");
});

test("clicks are counted once per IP and job inside the window", () => {
  const now = 1_700_000_000_000;
  assert.equal(shouldCountClick("1.2.3.4", "job-a", now), true);
  assert.equal(shouldCountClick("1.2.3.4", "job-a", now + 1000), false);
  assert.equal(shouldCountClick("1.2.3.4", "job-b", now + 1000), true);
  assert.equal(shouldCountClick("1.2.3.4", "job-a", now + 11 * 60 * 1000), true);
});

test("admin keys are compared without a short-circuit equality", () => {
  assert.equal(keysMatch("correct-horse", "correct-horse"), true);
  assert.equal(keysMatch("wrong", "correct-horse"), false);
  assert.equal(keysMatch("", "correct-horse"), false);
  assert.equal(keysMatch("correct-horse", ""), false);
});

test("CORS allows this site and its Vercel previews only", () => {
  assert.equal(isAllowedOrigin(undefined), true);
  assert.equal(isAllowedOrigin("https://www.goojob.io"), true);
  assert.equal(isAllowedOrigin("https://goojob.io"), true);
  assert.equal(isAllowedOrigin("https://goojob-frontend.vercel.app"), true);
  assert.equal(isAllowedOrigin("https://goojob-frontend-git-cursor-site-audit-emmacon-s-projects.vercel.app"), true);
  assert.equal(isAllowedOrigin("https://evil.vercel.app"), false);
  assert.equal(isAllowedOrigin("https://not-goojob.io"), false);
});

test("a disallowed browser origin gets 403", async () => {
  const { isAllowedOrigin: allow } = require("../services/origins");
  const app = express();
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !allow(origin)) return res.status(403).json({ error: "Origin not allowed" });
    next();
  });
  app.get("/health", (req, res) => res.json({ ok: true }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const blocked = await fetch(`${base}/health`, { headers: { Origin: "https://evil.vercel.app" } });
    assert.equal(blocked.status, 403);
    const ok = await fetch(`${base}/health`, { headers: { Origin: "https://www.goojob.io" } });
    assert.equal(ok.status, 200);
  } finally {
    server.close();
  }
});
