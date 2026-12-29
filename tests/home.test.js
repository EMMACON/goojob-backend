const test = require("node:test");
const assert = require("node:assert/strict");
const home = require("../services/home");

const shell = `<!DOCTYPE html><html><head>
<meta name="google-site-verification" content="BKYqMyh3-O3IZlsIpA8CF4z8tSMgYmYdBW2cPzC1q80" />
<title>Goojob — The Search Engine for Jobs</title>
<link rel="canonical" href="https://www.goojob.io/" />
<script>GTM-TJZLWC74</script>
</head><body><div id="root"><main class="hero"><h1>Goojob</h1>
<section class="latest-section" id="latest-mount" aria-labelledby="latest-heading">
    <h2 class="latest-heading" id="latest-heading">Latest jobs</h2>
    <div class="latest-list"><div class="latest-card">
      <a class="latest-card-main" href="/jobs/receptionist-accor-51a21a1c-2f57-4bc1-b613-faab19c19792"><h3 class="latest-title">Receptionist</h3></a>
    </div></div>
  </section></main></div>
<script type="application/json" id="recent-data">[{"id":"51a21a1c-2f57-4bc1-b613-faab19c19792"}]</script>
</body></html>`;

const fresh = {
  id: "4dc2b7c2-c6dc-4f47-9297-3e1afb13f28d",
  title: "Hostess",
  company: "Accor",
  location: "paris, fr",
  remote: false,
  type: "fulltime_permanent",
  apply_url: "https://careers.accor.com/hostess",
  posted_at: new Date().toISOString(),
};

test("homepage replaces build-time latest jobs with the current list", () => {
  const html = home.renderHome(shell, [fresh]);
  assert.equal(html.includes("receptionist-accor"), false);
  assert.ok(html.includes('href="/jobs/hostess-accor-4dc2b7c2-c6dc-4f47-9297-3e1afb13f28d"'));
  assert.ok(html.includes('href="https://careers.accor.com/hostess"'));
  assert.ok(html.includes("Accor · paris, FR · Full-time"));
  assert.ok(html.includes('"id":"4dc2b7c2-c6dc-4f47-9297-3e1afb13f28d"'));
  assert.equal((html.match(/id="recent-data"/g) || []).length, 1);
  for (const needle of ["GTM-TJZLWC74", "google-site-verification", 'rel="canonical" href="https://www.goojob.io/"', "<title>Goojob — The Search Engine for Jobs</title>"]) {
    assert.ok(html.includes(needle), needle);
  }
});

test("homepage drops stale cards when there are no fresh jobs", () => {
  const html = home.renderHome(shell, []);
  assert.equal(html.includes("receptionist-accor"), false);
  assert.equal(html.includes("recent-data"), false);
  assert.ok(html.includes('<section id="latest-mount" hidden></section>'));
  const again = home.renderHome(html, [fresh]);
  assert.ok(again.includes("hostess-accor"));
});

test("homepage skips jobs without a safe apply link", () => {
  const html = home.renderHome(shell, [{ ...fresh, apply_url: "javascript:alert(1)" }]);
  assert.equal(html.includes("javascript:"), false);
  assert.equal(html.includes("hostess-accor"), false);
});
