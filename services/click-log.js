const WINDOW_MS = 10 * 60 * 1000;
const seen = new Map();

function shouldCountClick(ip, jobId, now = Date.now()) {
  const key = `${String(ip || "")}|${String(jobId || "")}`;
  const prev = seen.get(key);
  if (prev && now - prev < WINDOW_MS) return false;
  seen.set(key, now);
  if (seen.size > 5000) seen.delete(seen.keys().next().value);
  return true;
}

module.exports = { shouldCountClick, WINDOW_MS };
