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

  const campus = postalAddress("Cleveland Clinic Main Campus", { company: "Cleveland Clinic" });
  assert.equal(campus, null);
  assert.equal(postalAddress("Mentor Hospital"), null);
  assert.equal(postalAddress("MOQ - GMC West Central Park Campus"), null);
  const clinic = postalAddress("MMCIA - MercyOne Clive Clinic Central IA");
  assert.equal(clinic.address.addressLocality, undefined);
  assert.equal(clinic.address.addressRegion, "IA");
  assert.equal(clinic.address.addressCountry, "US");

  const hartford = postalAddress("Saint Francis Hospital - Hartford, CT");
  assert.equal(hartford.address.addressLocality, "Hartford");
  assert.equal(hartford.address.addressRegion, "CT");
  assert.equal(hartford.address.addressCountry, "US");

  const munich = postalAddress("Munich Office");
  assert.equal(munich.address.addressLocality, "Munich");
  assert.equal(munich.address.addressCountry, "DE");

  const accor = postalAddress("Delano London London United Kingdom");
  assert.equal(accor.address.addressLocality, "London");
  assert.equal(accor.address.addressCountry, "GB");
  const paris = postalAddress("Novotel Paris Centre Tour Eiffel Paris France");
  assert.equal(paris.address.addressLocality, "Paris");
  assert.equal(paris.address.addressCountry, "FR");
  const bandung = postalAddress("Pullman Bandung Grand Central Bandung Indonesia");
  assert.equal(bandung.address.addressLocality, "Bandung");
  assert.equal(bandung.address.addressCountry, "ID");
  const sopot = postalAddress("Sofitel Grand Sopot Sopot Poland");
  assert.equal(sopot.address.addressLocality, "Sopot");
  assert.equal(sopot.address.addressCountry, "PL");
  const mexico = postalAddress("Hyde Mexico City Reforma Angel Mexico City Mexico");
  assert.equal(mexico.address.addressLocality, "Mexico City");
  assert.equal(mexico.address.addressCountry, "MX");

  const vietnam = postalAddress("Viet Nam");
  assert.equal(vietnam.address.addressCountry, "VN");
  assert.equal(vietnam.address.addressLocality, undefined);

  const stFrancis = postalAddress("WI St Francis");
  assert.equal(stFrancis.address.addressLocality, "St Francis");
  assert.equal(stFrancis.address.addressRegion, "WI");
  assert.equal(stFrancis.address.addressCountry, "US");

  const scottsdale = postalAddress("Scottsdale AZ - Technology & Digital Commerce Center");
  assert.equal(scottsdale.address.addressLocality, "Scottsdale");
  assert.equal(scottsdale.address.addressRegion, "AZ");
  assert.equal(scottsdale.address.addressCountry, "US");

  const lucknow = postalAddress("Lucknow, Uttar Pradesh, India");
  assert.equal(lucknow.address.addressLocality, "Lucknow");
  assert.equal(lucknow.address.addressRegion, "Uttar Pradesh");
  assert.equal(lucknow.address.addressCountry, "IN");

  const atlanta = postalAddress("Atlanta, Georgia");
  assert.equal(atlanta.address.addressLocality, "Atlanta");
  assert.equal(atlanta.address.addressRegion, "GA");
  assert.equal(atlanta.address.addressCountry, "US");
  const tbilisi = postalAddress("Tbilisi, Georgia");
  assert.equal(tbilisi.address.addressLocality, "Tbilisi");
  assert.equal(tbilisi.address.addressCountry, "GE");
  assert.equal(tbilisi.address.addressRegion, undefined);

  const weston = postalAddress("Florida Weston Hospital");
  assert.equal(weston.address.addressLocality, undefined);
  assert.equal(weston.address.addressRegion, "FL");
  assert.equal(weston.address.addressCountry, "US");

  const phoenix = postalAddress("BUMC Phoenix (1111 E McDowell Rd)");
  assert.equal(phoenix.address.addressLocality, "Phoenix");
  assert.equal(phoenix.address.addressRegion, undefined);
  assert.equal(phoenix.address.addressCountry, "US");
  assert.equal(phoenix.address.streetAddress, "1111 E McDowell Rd");

  const surfers = postalAddress("8 Esplanade 4217 Surfers Paradise Au");
  assert.equal(surfers.address.addressLocality, undefined);
  assert.equal(surfers.address.addressCountry, "AU");
  assert.equal(surfers.address.postalCode, "4217");

  const remoteUs = postalAddress("Remote-US");
  assert.equal(remoteUs.address.addressCountry, "US");
  assert.equal(remoteUs.address.addressLocality, undefined);
  assert.equal(remoteUs.requirements[0].name, "United States");

  const turkiye = postalAddress("Türkiye");
  assert.equal(turkiye.address.addressCountry, "TR");
  assert.equal(turkiye.address.addressLocality, undefined);

  const stLouis = postalAddress("Mercy Hospital St Louis");
  assert.equal(stLouis.address.addressLocality, "St. Louis");
  assert.equal(stLouis.address.addressCountry, "US");

  const latam = postalAddress("LATAM");
  assert.equal(latam.address, null);
  assert.equal(latam.requirements[0]["@type"], "AdministrativeArea");
  assert.equal(latam.requirements[0].name, "Latin America");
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
