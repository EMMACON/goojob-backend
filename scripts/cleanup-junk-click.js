#!/usr/bin/env node
// Deletes the single audit row job_clicks.job_id = 'not-a-real-id'.
// Run from the backend repo with SUPABASE_URL and SUPABASE_SERVICE_KEY set:
//   node scripts/cleanup-junk-click.js
const axios = require("axios");

const id = "not-a-real-id";
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_KEY;

async function main() {
  if (!url || !key) {
    console.error("Set SUPABASE_URL and SUPABASE_SERVICE_KEY, then run: node scripts/cleanup-junk-click.js");
    process.exit(1);
  }
  const endpoint = `${url.replace(/\/$/, "")}/rest/v1/job_clicks?job_id=eq.${encodeURIComponent(id)}`;
  const res = await axios.delete(endpoint, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: "return=representation",
    },
    timeout: 15000,
    validateStatus: () => true,
  });
  if (res.status >= 300) {
    console.error(`Delete failed: HTTP ${res.status}`);
    process.exit(1);
  }
  const removed = Array.isArray(res.data) ? res.data.length : 0;
  console.log(removed ? `Deleted ${removed} job_clicks row for ${id}.` : `No job_clicks row for ${id}.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
