// JobPosting fields Google asks for, filled only from data the source
// actually gave us. Unknown pieces are left off. Nothing here is guessed
// from a company name or a default city.
const { COUNTRY_BY_CODE, US_STATES, CA_PROVINCES, lookupPlace, fold } = require("./places");
const { normalizeEmploymentType } = require("./normalize");

const REMOTE_ONLY = /^(remote|remotely|wfh|work from home|working from home|anywhere|worldwide|distributed|home[ -]?based|fully remote)$/i;

const US_STATE_NAME = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA",
  colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA",
  kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS",
  missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH",
  "new jersey": "NJ", "new mexico": "NM", "north carolina": "NC", "north dakota": "ND",
  ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX",
  utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV",
  wisconsin: "WI", wyoming: "WY", "district of columbia": "DC",
};

const CA_PROVINCE_NAME = {
  alberta: "AB", "british columbia": "BC", manitoba: "MB", "new brunswick": "NB",
  "newfoundland and labrador": "NL", "nova scotia": "NS", ontario: "ON",
  "prince edward island": "PE", quebec: "QC", saskatchewan: "SK",
};

const EMPLOYMENT = {
  "Full-time": "FULL_TIME",
  "Part-time": "PART_TIME",
  Contract: "CONTRACTOR",
  Internship: "INTERN",
};

function employmentTypeFor(job = {}) {
  const stored = normalizeEmploymentType(job.type, job.title);
  const text = `${job.title || ""}\n${job.description || ""}`;
  if (stored === "Internship") return "INTERN";
  if (stored === "Part-time") return "PART_TIME";
  if (stored === "Full-time") return "FULL_TIME";
  if (stored === "Contract") {
    const temporary = /\btemporary\b/i.test(text) || /\btemp (role|position|job)\b/i.test(text);
    const contract = /\b(contract|contractor|freelance)\b/i.test(text);
    if (temporary && !contract) return "TEMPORARY";
    return "CONTRACTOR";
  }
  if (/\bintern(ship)?s?\b/i.test(text)) return "INTERN";
  if (/\bpart[-\s]?time\b/i.test(text)) return "PART_TIME";
  if (/\bfull[-\s]?time\b/i.test(text)) return "FULL_TIME";
  if (/\b(contract role|contract position|contractor|freelance)\b/i.test(text)) return "CONTRACTOR";
  if (/\btemporary (role|position|job)\b/i.test(text) || /\btemp (role|position|job)\b/i.test(text)) return "TEMPORARY";
  return "";
}

const UNIT_PATTERNS = [
  [/\b(per annum|p\.?\s*a\.?|annually|annual(?:ly)?|yearly|per year|a year|\/\s*(?:yr|year))\b/i, "YEAR"],
  [/\b(per month|monthly|a month|\/\s*(?:mo|month))\b/i, "MONTH"],
  [/\b(per hour|hourly|an hour|a hour|\/\s*(?:hr|hour))\b/i, "HOUR"],
  [/\b(per week|weekly|a week|\/\s*(?:wk|week))\b/i, "WEEK"],
  [/\b(per day|daily|a day|\/\s*day)\b/i, "DAY"],
];

function unitText(window) {
  for (const [pattern, unit] of UNIT_PATTERNS) {
    if (pattern.test(window)) return unit;
  }
  return "";
}

function currencyIn(window) {
  if (/A\$|AU\$|\bAUD\b/i.test(window)) return "AUD";
  if (/C\$|CA\$|\bCAD\b/i.test(window)) return "CAD";
  if (/NZ\$|\bNZD\b/i.test(window)) return "NZD";
  if (/\bGBP\b|£/.test(window)) return "GBP";
  if (/\bEUR\b|€/.test(window)) return "EUR";
  if (/\bUSD\b|US\$|\$/.test(window)) return "USD";
  if (/\bINR\b|₹/.test(window)) return "INR";
  if (/\bNGN\b|₦/.test(window)) return "NGN";
  if (/\bGHS\b|₵/.test(window)) return "GHS";
  if (/\bZAR\b/.test(window)) return "ZAR";
  if (/\bCHF\b/.test(window)) return "CHF";
  if (/\bSGD\b/.test(window)) return "SGD";
  if (/\bJPY\b|\byen\b/i.test(window)) return "JPY";
  if (/\bCNY\b|\byuan\b|\bRMB\b/i.test(window)) return "CNY";
  return "";
}

function moneyNumber(token) {
  let raw = String(token || "").trim();
  const thousands = /k$/i.test(raw);
  raw = raw.replace(/k$/i, "");
  let num;
  if (/^\d{1,3}(\.\d{3})+$/.test(raw)) num = Number(raw.replace(/\./g, ""));
  else num = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;
  if (thousands) num *= 1000;
  if (!thousands && raw.replace(/,/g, "").length === 4 && num >= 1900 && num <= 2100) return null;
  return num;
}

function plausible(num, unit) {
  if (num == null || num <= 0) return false;
  if (unit === "HOUR") return num >= 5 && num <= 1000;
  if (unit === "DAY") return num >= 40 && num <= 5000;
  if (unit === "WEEK") return num >= 100 && num <= 20000;
  if (unit === "MONTH") return num >= 200 && num <= 100000;
  if (unit === "YEAR") return num >= 1000 && num <= 5000000;
  return false;
}

function baseSalaryFor(text) {
  const source = String(text || "");
  if (!source) return null;
  const re = /(?:A\$|AU\$|C\$|CA\$|NZ\$|US\$|[$£€₹₦₵]|\b(?:USD|GBP|EUR|CAD|AUD|NZD|INR|NGN|GHS|ZAR|CHF|SGD|JPY|CNY|RMB)\b)/gi;
  let match;
  while ((match = re.exec(source))) {
    const start = Math.max(0, match.index - 24);
    const window = source.slice(start, Math.min(source.length, match.index + 80));
    const currency = currencyIn(window);
    const unit = unitText(window);
    if (!currency || !unit) continue;
    if (/\b(401\s*\(?k\)?|bonus|equity|rsus?|stock option|commission)\b/i.test(window) && !/\b(salary|base pay|base salary|compensation|wage)\b/i.test(window)) {
      continue;
    }
    const nums = [];
    const numRe = /\d{1,3}(?:[,\s]\d{3})+(?:\.\d+)?|\d+(?:\.\d{3})+|\d+(?:\.\d+)?\s*[kK]\b|\d+(?:\.\d+)?/g;
    let n;
    while ((n = numRe.exec(window))) {
      const value = moneyNumber(n[0].replace(/\s+/g, ""));
      if (value != null) nums.push(value);
      if (nums.length === 2) break;
    }
    if (!nums.length) continue;
    const min = nums[0];
    const max = nums.length > 1 ? Math.max(nums[0], nums[1]) : null;
    const low = nums.length > 1 ? Math.min(nums[0], nums[1]) : min;
    if (!plausible(low, unit) || (max != null && !plausible(max, unit))) continue;
    const quantitative = { "@type": "QuantitativeValue", unitText: unit };
    if (max != null && max !== low) {
      quantitative.minValue = low;
      quantitative.maxValue = max;
    } else {
      quantitative.value = low;
    }
    return { "@type": "MonetaryAmount", currency, value: quantitative };
  }
  return null;
}

function countryFrom(part) {
  const key = fold(part);
  if (!key) return null;
  if (/^(usa|u\.s\.a\.|u\.s\.|us|united states|united states of america|america)$/.test(key)) {
    return { code: "US", name: "United States" };
  }
  if (/^(uk|u\.k\.|united kingdom|great britain|britain|england|scotland|wales)$/.test(key)) {
    return { code: "GB", name: "United Kingdom" };
  }
  if (key === "uae" || key === "united arab emirates") return { code: "AE", name: "United Arab Emirates" };
  const place = lookupPlace(part);
  if (place?.kind === "country" && place.code) {
    const code = place.code.toUpperCase();
    return { code, name: COUNTRY_BY_CODE[place.code] || place.name };
  }
  return null;
}

function usStateCode(part) {
  const trimmed = String(part || "").trim();
  if (/^[A-Za-z]{2}$/.test(trimmed) && US_STATES.has(trimmed.toLowerCase())) return trimmed.toUpperCase();
  return "";
}

function caProvince(part) {
  const trimmed = String(part || "").trim();
  if (/^[A-Za-z]{2}$/.test(trimmed) && CA_PROVINCES.has(trimmed.toLowerCase()) && !US_STATES.has(trimmed.toLowerCase())) {
    return trimmed.toUpperCase();
  }
  return CA_PROVINCE_NAME[fold(trimmed)] || "";
}

function streetOf(part) {
  const value = String(part || "").trim();
  if (/^\d{1,6}\s+[A-Za-z0-9.'’\- ]+\b(street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|way|court|ct|plaza|square)\b\.?$/i.test(value)) {
    return value.replace(/\s+/g, " ");
  }
  return "";
}

function takePostal(raw) {
  const us = raw.match(/\b\d{5}(?:-\d{4})?\b/);
  if (us) return { code: us[0], rest: raw.replace(us[0], " ") };
  const uk = raw.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i);
  if (uk) return { code: uk[0].toUpperCase(), rest: raw.replace(uk[0], " ") };
  const ca = raw.match(/\b[A-Z]\d[A-Z]\s*\d[A-Z]\d\b/i);
  if (ca) return { code: ca[0].toUpperCase(), rest: raw.replace(ca[0], " ") };
  return { code: "", rest: raw };
}

function postalAddress(location) {
  const taken = takePostal(String(location || ""));
  const parts = taken.rest
    .split(/[,|·•]/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part && !REMOTE_ONLY.test(part));

  let street = "";
  let region = "";
  let country = null;
  const localities = [];

  for (const part of parts) {
    const streetHit = streetOf(part);
    if (streetHit && !street) {
      street = streetHit;
      continue;
    }
    const state = usStateCode(part);
    if (state) {
      region = region || state;
      country = country || { code: "US", name: "United States" };
      continue;
    }
    const province = caProvince(part);
    if (province && /^[A-Z]{2}$/.test(province)) {
      region = region || province;
      country = country || { code: "CA", name: "Canada" };
      continue;
    }
    const asCountry = countryFrom(part);
    if (asCountry) {
      country = asCountry;
      continue;
    }
    const city = lookupPlace(part);
    if (city?.kind === "city") {
      localities.push(city.city);
      if (!country && city.country) country = countryFrom(city.country);
      continue;
    }
    const stateName = US_STATE_NAME[fold(part)];
    const provinceName = CA_PROVINCE_NAME[fold(part)];
    if (stateName || provinceName) {
      region = region || stateName || provinceName;
      if (stateName) country = country || { code: "US", name: "United States" };
      if (provinceName) country = country || { code: "CA", name: "Canada" };
      continue;
    }
    localities.push(part);
  }

  const address = { "@type": "PostalAddress" };
  if (street) address.streetAddress = street;
  if (localities[0]) address.addressLocality = localities[0];
  if (region) address.addressRegion = region;
  if (taken.code) address.postalCode = taken.code;
  if (country?.code) address.addressCountry = country.code;
  if (Object.keys(address).length === 1) return null;
  return { address, countryName: country?.name || "" };
}

module.exports = {
  employmentTypeFor,
  baseSalaryFor,
  postalAddress,
};
