// Browser origins allowed to call the API. Preview hosts are this
// project's Vercel app only, not every vercel.app site.
function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (
    origin === "https://goojob.io" ||
    origin === "https://www.goojob.io" ||
    origin === "http://localhost:5173" ||
    (process.env.FRONTEND_URL && origin === process.env.FRONTEND_URL)
  ) {
    return true;
  }
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  return /^goojob-frontend(-[a-z0-9-]+)?\.vercel\.app$/.test(url.hostname);
}

module.exports = { isAllowedOrigin };
