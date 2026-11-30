// ─────────────────────────────────────────────────────────────
// Google Indexing API — tells Google about new job pages within hours
// instead of waiting for the sitemap. Google allows this API only for
// pages with JobPosting (or BroadcastEvent) markup, which job pages have.
//
// Off unless both env vars are set:
//   GOOGLE_INDEXING_CLIENT_EMAIL  service account email
//   GOOGLE_INDEXING_PRIVATE_KEY   its private key (\n escapes are fine)
// Optional: GOOGLE_INDEXING_DAILY_LIMIT (default 180; Google's default
// quota is 200 publish requests per day).
// ─────────────────────────────────────────────────────────────
const crypto = require("crypto");
const axios = require("axios");
const { SITE_ORIGIN, jobPath } = require("./seo");

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const PUBLISH_URL = "https://indexing.googleapis.com/v3/urlNotifications:publish";
const SCOPE = "https://www.googleapis.com/auth/indexing";

const sent = new Set();
const today = { day: "", count: 0 };
let token = { value: "", exp: 0 };

function config() {
  const email = process.env.GOOGLE_INDEXING_CLIENT_EMAIL;
  const key = (process.env.GOOGLE_INDEXING_PRIVATE_KEY || "").replace(/\\n/g, "\n");
  const limit = Number(process.env.GOOGLE_INDEXING_DAILY_LIMIT) || 180;
  return email && key ? { email, key, limit } : null;
}

function b64url(input) {
  return Buffer.from(input).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function signJwt({ email, key }, now = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }));
  const signature = crypto.createSign("RSA-SHA256").update(`${header}.${claims}`).sign(key);
  return `${header}.${claims}.${b64url(signature)}`;
}

async function accessToken(cfg) {
  if (token.value && Date.now() < token.exp - 60000) return token.value;
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: signJwt(cfg),
  });
  const res = await axios.post(TOKEN_URL, body.toString(), {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    timeout: 10000,
  });
  token = { value: res.data.access_token, exp: Date.now() + (res.data.expires_in || 3600) * 1000 };
  return token.value;
}

// Pick the newest jobs not yet announced, within today's remaining quota.
function pickJobs(index, { limit, alreadySent = sent, usedToday = 0 }) {
  const room = Math.max(0, limit - usedToday);
  return index.filter((job) => job.id && !alreadySent.has(job.id)).slice(0, room);
}

async function publishNewJobs(index) {
  const cfg = config();
  if (!cfg) return { skipped: "not configured" };
  const day = new Date().toISOString().slice(0, 10);
  if (today.day !== day) {
    today.day = day;
    today.count = 0;
  }
  const jobs = pickJobs(index, { limit: cfg.limit, usedToday: today.count });
  if (!jobs.length) return { published: 0 };

  const auth = await accessToken(cfg);
  let published = 0;
  for (const job of jobs) {
    try {
      await axios.post(
        PUBLISH_URL,
        { url: `${SITE_ORIGIN}${jobPath(job)}`, type: "URL_UPDATED" },
        { headers: { Authorization: `Bearer ${auth}` }, timeout: 10000 }
      );
      sent.add(job.id);
      today.count += 1;
      published += 1;
    } catch (err) {
      const status = err.response?.status;
      console.error(`[indexing] ${status || ""} ${err.message}`);
      if (status === 429 || status === 403) break; // quota or permission: stop for now
    }
  }
  return { published };
}

module.exports = { publishNewJobs, pickJobs, signJwt, config };
