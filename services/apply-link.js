// Decide whether an employer's apply URL is gone. 429 and 5xx are
// inconclusive so a busy Workday board is not treated as closed.
function classifyApplyResponse(status, finalUrl) {
  const code = Number(status) || 0;
  if (code === 429 || code >= 500 || code === 0) return "inconclusive";
  if (code === 404 || code === 410) return "dead";
  try {
    const url = new URL(finalUrl);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    const greenhouse = host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io";
    if (greenhouse && url.searchParams.get("error") === "true") return "dead";
  } catch {
    return "inconclusive";
  }
  return "ok";
}

module.exports = { classifyApplyResponse };
