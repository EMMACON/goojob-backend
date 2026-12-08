const test = require("node:test");
const assert = require("node:assert/strict");
const { extractLocation } = require("../crawlers/lever");
const { extractAshbyLocation } = require("../crawlers/ashby");

test("Lever keeps the posting location on a remote job", () => {
  assert.equal(extractLocation({ workplaceType: "remote", categories: { location: "New York" } }), "Remote, New York");
  assert.equal(extractLocation({ workplaceType: "remote", categories: { location: "Remote - US" } }), "Remote - US");
  assert.equal(extractLocation({ workplaceType: "remote", categories: {} }), "Remote");
  assert.equal(extractLocation({ workplaceType: "on-site", categories: { location: "London" } }), "London");
});

test("Ashby keeps the named place and the postal address on that job", () => {
  assert.equal(
    extractAshbyLocation({
      isRemote: true,
      location: "Remote-US",
      address: { postalAddress: { addressCountry: "United States" } },
    }),
    "Remote-US, United States"
  );
  assert.equal(
    extractAshbyLocation({
      isRemote: false,
      location: "San Francisco",
      locationIds: ["x"],
      address: { postalAddress: { addressLocality: "San Francisco", addressRegion: "California", addressCountry: "USA" } },
    }),
    "San Francisco, California, USA"
  );
  assert.equal(extractAshbyLocation({ isRemote: true, location: "" }), "Remote");
});
