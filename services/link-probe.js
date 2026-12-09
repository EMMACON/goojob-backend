const axios = require("axios");
const { classifyApplyResponse } = require("./apply-link");

const cursor = { offset: 0 };

async function probeApplyLinks({ limit = 40 } = {}) {
  const { getSeoIndex, deleteJobsByIds } = require("./db");
  const index = await getSeoIndex();
  if (!index.length) return { checked: 0, removed: 0, inconclusive: 0 };
  const start = cursor.offset % index.length;
  const batch = [];
  for (let i = 0; i < Math.min(limit, index.length); i += 1) {
    batch.push(index[(start + i) % index.length]);
  }
  cursor.offset = (start + batch.length) % index.length;
  const dead = [];
  let inconclusive = 0;
  let blocked = false;
  for (const job of batch) {
    if (blocked) break;
    const target = String(job.apply_url || "");
    if (!/^https?:\/\//i.test(target)) continue;
    try {
      const res = await axios.get(target, {
        timeout: 8000,
        maxRedirects: 5,
        validateStatus: () => true,
        headers: { "User-Agent": "Goojob/1.0 (+https://www.goojob.io/bot)" },
      });
      const finalUrl = res.request?.res?.responseUrl || target;
      const verdict = classifyApplyResponse(res.status, finalUrl);
      if (verdict === "dead") dead.push(job.id);
      else if (verdict === "inconclusive") {
        inconclusive += 1;
        if (res.status === 429) blocked = true;
      }
    } catch {
      inconclusive += 1;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  const removed = dead.length ? await deleteJobsByIds(dead) : 0;
  if (removed) console.log(`[links] removed ${removed} jobs with dead apply URLs`);
  return { checked: batch.length, removed, inconclusive };
}

module.exports = { probeApplyLinks };
