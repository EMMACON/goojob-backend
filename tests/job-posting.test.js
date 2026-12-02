const test = require("node:test");
const assert = require("node:assert/strict");
const seo = require("../services/seo");
const { employmentTypeFor, baseSalaryFor, postalAddress } = require("../services/job-posting");

test("employmentType uses the stored type and clear wording only", () => {
  assert.equal(employmentTypeFor({ type: "Full-time", title: "Engineer" }), "FULL_TIME");
  assert.equal(employmentTypeFor({ type: "Part-time" }), "PART_TIME");
  assert.equal(employmentTypeFor({ type: "Contract", title: "Designer" }), "CONTRACTOR");
  assert.equal(employmentTypeFor({ type: "Contract", title: "Temporary Receptionist" }), "TEMPORARY");
  assert.equal(employmentTypeFor({ type: "Internship" }), "INTERN");
  assert.equal(employmentTypeFor({ type: "", title: "Engineering Intern" }), "INTERN");
  assert.equal(employmentTypeFor({ type: "", title: "Internal Communications Manager" }), "");
  assert.equal(employmentTypeFor({ type: "", description: "This is a part-time role." }), "PART_TIME");
  assert.equal(employmentTypeFor({ type: "", title: "Account Executive", description: "Talk to customers." }), "");
});

test("baseSalary parses stated pay and ignores everything else", () => {
  const range = baseSalaryFor("Compensation is $120,000 - $150,000 per year plus equity.");
  assert.equal(range.currency, "USD");
  assert.equal(range.value.unitText, "YEAR");
  assert.equal(range.value.minValue, 120000);
  assert.equal(range.value.maxValue, 150000);
  assert.equal(range.value.value, undefined);

  const hourly = baseSalaryFor("Pay rate: USD 45/hour");
  assert.deepEqual(hourly.value, { "@type": "QuantitativeValue", unitText: "HOUR", value: 45 });

  const pounds = baseSalaryFor("Salary £45,000 per annum");
  assert.equal(pounds.currency, "GBP");
  assert.equal(pounds.value.value, 45000);
  assert.equal(pounds.value.unitText, "YEAR");

  const monthly = baseSalaryFor("€3,500 per month");
  assert.equal(monthly.currency, "EUR");
  assert.equal(monthly.value.value, 3500);
  assert.equal(monthly.value.unitText, "MONTH");

  const shorthand = baseSalaryFor("Base salary $80k-$95k annually");
  assert.equal(shorthand.value.minValue, 80000);
  assert.equal(shorthand.value.maxValue, 95000);

  assert.equal(baseSalaryFor("Join us in 2024. Great team."), null);
  assert.equal(baseSalaryFor("$120,000"), null);
  assert.equal(baseSalaryFor("401(k) match of $5,000 per year"), null);
  assert.equal(baseSalaryFor("We have a competitive package."), null);
});

test("postal address keeps only pieces present in the location", () => {
  const denver = postalAddress("123 Market Street, Denver, CO 80202");
  assert.equal(denver.address.streetAddress, "123 Market Street");
  assert.equal(denver.address.addressLocality, "Denver");
  assert.equal(denver.address.addressRegion, "CO");
  assert.equal(denver.address.postalCode, "80202");
  assert.equal(denver.address.addressCountry, "US");
  assert.equal(denver.countryName, "United States");

  const london = postalAddress("London, UK");
  assert.equal(london.address.addressLocality, "London");
  assert.equal(london.address.addressCountry, "GB");
  assert.equal(london.address.streetAddress, undefined);
  assert.equal(london.address.postalCode, undefined);
  assert.equal(london.address.addressRegion, undefined);

  const accra = postalAddress("Accra, Ghana");
  assert.equal(accra.address.addressLocality, "Accra");
  assert.equal(accra.address.addressCountry, "GH");

  assert.equal(postalAddress("Remote"), null);
  assert.equal(postalAddress(""), null);
  const countryOnly = postalAddress("United States");
  assert.equal(countryOnly.address.addressCountry, "US");
  assert.equal(countryOnly.address.addressLocality, undefined);
});

test("JobPosting sample uses real salary, type, and address and keeps the employer apply link", () => {
  const job = {
    id: "3f2b8c1a-1111-4a2b-9c3d-123456789abc",
    title: "Staff Accountant",
    company: "FHI 360",
    location: "Accra, Ghana",
    remote: false,
    type: "Full-time",
    description: "Salary is GHS 180,000 per year. Apply on the company site.",
    apply_url: "https://www.fhi360.org/careers/staff-accountant",
    posted_at: "2026-11-01T00:00:00.000Z",
  };
  const schema = seo.jobPostingSchema(job);
  assert.equal(schema["@type"], "JobPosting");
  assert.equal(schema.employmentType, "FULL_TIME");
  assert.equal(schema.baseSalary.currency, "GHS");
  assert.equal(schema.baseSalary.value.value, 180000);
  assert.equal(schema.baseSalary.value.unitText, "YEAR");
  assert.equal(schema.jobLocation.address.addressLocality, "Accra");
  assert.equal(schema.jobLocation.address.addressCountry, "GH");
  assert.equal(schema.jobLocation.address.streetAddress, undefined);
  assert.equal(schema.jobLocationType, undefined);
  assert.equal(schema.url, `https://www.goojob.io/jobs/staff-accountant-fhi-360-${job.id}`);
  const html = seo.renderJobPage(job);
  assert.ok(html.includes('href="https://www.fhi360.org/careers/staff-accountant"'));
  assert.ok(!html.includes("directApply"));
  const empty = Object.values(schema.jobLocation.address).every((value) => value !== "");
  assert.equal(empty, true);
});
