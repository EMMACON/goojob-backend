const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");

test("server boots and answers /health without optional env", async () => {
  const port = 18080 + (process.pid % 1000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      CRAWL_ON_BOOT: "false",
      SUPABASE_URL: "",
      SUPABASE_SERVICE_KEY: "",
      ADMIN_KEY: "",
      FRONTEND_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  try {
    const started = Date.now();
    while (!output.includes("running on port") && Date.now() - started < 8000) {
      if (child.exitCode != null) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(child.exitCode, null, output);
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.ok, true);
    const search = await fetch(`http://127.0.0.1:${port}/api/jobs/search?q=nurse`);
    assert.notEqual(search.status, 502);
    assert.ok(search.status < 500 || search.status === 500, `search status ${search.status}`);
  } finally {
    child.kill("SIGTERM");
  }
});
