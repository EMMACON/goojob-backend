require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { isAllowedOrigin } = require("./services/origins");
const rateLimit = require("express-rate-limit");
const cron = require("node-cron");
const jobsRouter = require("./routes/jobs");
const crawlerRouter = require("./crawlers/crawler-route");
const adminRouter = require("./routes/admin");
const seoRouter = require("./routes/seo");
const { runQuickCrawl, runFullCrawl, noteBootCrawl } = require("./crawlers/index");
const { getJobCount, getSeoIndex } = require("./services/db");
const { probeApplyLinks } = require("./services/link-probe");
const { publishNewJobs } = require("./services/indexing");
const { refreshFeed } = require("./services/sponsored");

const app = express();
const PORT = process.env.PORT || 3001;
app.disable("x-powered-by");

// Railway/Vercel sit behind a proxy — needed for correct client IPs (rate limiting)
app.set("trust proxy", 1);

// ─── CORS — actually enforce the allowed list ─────────────────
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    return res.status(403).json({ error: "Origin not allowed" });
  }
  next();
});
app.use(cors({
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) return callback(null, true);
    return callback(null, false);
  },
}));

// Cap request body size — nothing legitimate here is large
app.use(express.json({ limit: "100kb" }));

// ─── Rate limiting ────────────────────────────────────────────
// General public API limit
app.use("/api", rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, slow down." },
}));

// Stricter limit specifically on admin crawl endpoints
app.use("/api/crawler", rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many crawl requests." },
}));

// ─── Routes ───────────────────────────────────────────────────
app.use("/api/jobs", jobsRouter);
app.use("/api/crawler", crawlerRouter);
app.use("/api/admin", rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many admin requests." },
}));
app.use("/api/admin", adminRouter);
// Crawlable HTML pages + sitemaps, proxied from www.goojob.io by Vercel.
app.use(seoRouter);
app.get("/", (req, res) => res.json({ status: "Goojob API 🚀" }));
app.get("/health", (req, res) => res.json({ ok: true, uptime: process.uptime() }));

// ─── Cron Schedule ────────────────────────────────────────────
// In-process cron. A Railway restart used to wait up to six hours for the
// next tick, and a second crawl could start while the first was still going.
// The lock lives in the crawler. Boot runs one quick crawl unless opted out.
cron.schedule("0 */6 * * *", () => {
  console.log("[CRON] Quick crawl starting...");
  runQuickCrawl().catch((err) => console.error("[CRON] quick", err.message));
});
cron.schedule("0 2 * * *", () => {
  console.log("[CRON] Full crawl starting...");
  runFullCrawl().catch((err) => console.error("[CRON] full", err.message));
});

// Keep the SEO index loaded so landing pages and sitemaps never wait on
// a cold Supabase read. Five seconds after boot, then every 20 minutes,
// which is inside the 30 minute index TTL.
function warmSeoIndex() {
  getSeoIndex().catch((err) => console.error("[seo] warm-up failed:", err.message));
}
setTimeout(warmSeoIndex, 5000);
setInterval(warmSeoIndex, 20 * 60 * 1000);

cron.schedule("30 */6 * * *", () => {
  console.log("[CRON] Checking apply links");
  probeApplyLinks({ limit: 40 }).catch((err) => console.error("[CRON] links", err.message));
});

// Announce new job pages to Google (only if the Indexing API is configured).
cron.schedule("45 */6 * * *", () => {
  getSeoIndex()
    .then((index) => publishNewJobs(index))
    .then((result) => console.log("[CRON] indexing", JSON.stringify(result)))
    .catch((err) => console.error("[CRON] indexing", err.message));
});

// Sponsored partner feed (off unless SPONSORED_ENABLED=true).
cron.schedule("*/30 * * * *", () => {
  refreshFeed().catch((err) => console.error("[CRON] sponsored", err.message));
});

// ─── Start ────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ Goojob running on port ${PORT}`);
  // Warm the index-size cache so the first search doesn't wait on a count.
  getJobCount().catch(() => {});
  refreshFeed().catch(() => {});
  if (process.env.CRAWL_ON_BOOT !== "false") {
    noteBootCrawl();
    setTimeout(() => {
      console.log("[CRON] Boot crawl starting");
      runQuickCrawl().catch((err) => console.error("[CRON] boot", err.message));
    }, 20000);
  }
});
