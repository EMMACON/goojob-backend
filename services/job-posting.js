// JobPosting fields Google asks for, filled only from data the source
// actually gave us. Unknown pieces are left off. Nothing here is guessed
// from a company name or a default city.
const { COUNTRY_BY_CODE, US_STATES, CA_PROVINCES, lookupPlace, fold, CITIES, countryPhrases } = require("./places");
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
  if (/^[a-z]{2}$/.test(key) && !US_STATES.has(key) && !CA_PROVINCES.has(key) && COUNTRY_BY_CODE[key]) {
    return { code: key.toUpperCase(), name: COUNTRY_BY_CODE[key] };
  }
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

const FACILITY = /\b(campuses?|hospitals?|clinics?|medical|health|facilities|facility|headquarters|suite|floors?|towers?|offices?|cent(?:er|re)s?|universit(?:y|ies)|colleges?|schools?|institutes?|incorporated|corporation|resorts?|hotels?|buildings?|systems?)\b|\b(inc|llc|ltd|gmbh|corp|hq|med|ctr)\b/i;
const GENERIC_WORD = /^(central|west|east|north|south|main|downtown|metro|greater|area|region|district|county|city|town|state|province|the|and|of|de|la|le)$/i;
const FACILITY_WORD = /^(campus|campuses|hospital|hospitals|clinic|clinics|medical|health|facility|facilities|headquarters|hq|suite|floor|floors|tower|towers|office|offices|center|centre|centers|centres|university|college|school|institute|inc|llc|ltd|gmbh|corp|corporation|system|systems|resort|resorts|hotel|hotels|med|ctr|building|buildings|group|main|grand|digital|commerce|technology)$/i;
const CITY_KEYS = [...CITIES.keys()].sort((a, b) => b.length - a.length);
const US_NAME_BY_CODE = Object.fromEntries(Object.entries(US_STATE_NAME).map(([name, code]) => [code, name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())]));
const CA_NAME_BY_CODE = Object.fromEntries(Object.entries(CA_PROVINCE_NAME).map(([name, code]) => [code, name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase())]));

function decodeLocation(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function loosenRemote(text) {
  return String(text)
    .replace(/\b(remote|remotely|wfh|work from home)\s*[-–—/]+\s*/gi, "$1, ")
    .replace(/\s*[-–—/]+\s*(remote|remotely|wfh)\b/gi, ", $1");
}

const STATE_NAMES = Object.keys(US_STATE_NAME).sort((a, b) => b.length - a.length);

function stateInText(text) {
  const hay = ` ${fold(text)} `;
  for (const name of STATE_NAMES) {
    if (name === "georgia") continue;
    if (hay.includes(` ${name} `)) return US_STATE_NAME[name];
  }
  return "";
}

function leadingStateCode(text) {
  const match = String(text || "").match(/^([A-Z]{2})(?:\s|$)/);
  return match ? usStateCode(match[1]) : "";
}

function streetInside(text) {
  const match = String(text || "").match(/\b\d{1,6}\s+[A-Za-z0-9.'’\- ]{2,40}?\b(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|way|court|ct|plaza|square)\b\.?/i);
  return match ? match[0].replace(/\s+/g, " ").trim() : "";
}

const BROAD_REGIONS = {
  latam: "Latin America",
  "latin america": "Latin America",
  emea: "EMEA",
  apac: "APAC",
  "asia pacific": "Asia Pacific",
};

function knownCity(text) {
  const hay = ` ${fold(text)} `;
  for (const key of CITY_KEYS) {
    if (hay.includes(` ${key} `)) return CITIES.get(key);
  }
  return null;
}

function canonicalCity(token) {
  const known = lookupPlace(token);
  if (known?.kind === "city") return known.city;
  return String(token || "").replace(/\s+/g, " ").trim();
}

function plausibleCity(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length < 2 || text.length > 48) return false;
  if (/\d/.test(text) || /[&/]/.test(text)) return false;
  if (REMOTE_ONLY.test(text) || FACILITY.test(text)) return false;
  if (/^[A-Z0-9]{2,8}$/.test(text)) return false;
  if (!/^[\p{L}][\p{L}.'’\- ]+$/u.test(text)) return false;
  const words = text.split(" ");
  if (words.length > 4) return false;
  if (words.every((word) => GENERIC_WORD.test(word))) return false;
  return true;
}

function countryAtEnd(text) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  for (let count = Math.min(6, words.length); count >= 1; count -= 1) {
    const phrase = words.slice(-count).join(" ");
    const place = lookupPlace(phrase);
    if (place?.kind !== "country" || !place.code) continue;
    if (count < words.length) {
      const longer = lookupPlace(words.slice(-(count + 1)).join(" "));
      if (longer?.kind === "city") continue;
    }
    return { phrase, words: count, country: { code: place.code.toUpperCase(), name: place.name } };
  }
  return null;
}

function cityFromHead(head, expectedCountry) {
  const words = String(head || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const folded = words.map((word) => fold(word));
  for (let count = Math.min(3, words.length - 1); count >= 1; count -= 1) {
    const phrase = folded.slice(-count).join(" ");
    const earlier = folded.slice(0, -count);
    const repeated = earlier.some((_, index) => index + count <= earlier.length && earlier.slice(index, index + count).join(" ") === phrase);
    if (!repeated) continue;
    const original = words.slice(-count).join(" ");
    if (knownCity(original) || plausibleCity(original)) return canonicalCity(original);
  }
  const known = knownCity(head);
  if (!known) return "";
  if (expectedCountry && fold(known.country) !== fold(expectedCountry.name)) return "";
  if (expectedCountry) return known.city;
  const rest = fold(head).replace(fold(known.city), " ").replace(/\s+/g, " ").trim();
  if (!rest || rest.split(" ").every((word) => FACILITY_WORD.test(word) || GENERIC_WORD.test(word))) return known.city;
  return "";
}

function embeddedState(part) {
  const text = String(part || "").trim();
  const leading = text.match(/^([A-Za-z]{2})\s+(.+)$/);
  if (leading && usStateCode(leading[1]) && plausibleCity(leading[2])) {
    return { city: canonicalCity(leading[2]), region: usStateCode(leading[1]) };
  }
  const trailing = text.match(/^(.+?)\s+([A-Za-z]{2})$/);
  if (trailing && usStateCode(trailing[2]) && plausibleCity(trailing[1])) {
    return { city: canonicalCity(trailing[1]), region: usStateCode(trailing[2]) };
  }
  const provinceLead = text.match(/^([A-Za-z]{2})\s+(.+)$/);
  if (provinceLead && caProvince(provinceLead[1]) && plausibleCity(provinceLead[2])) {
    return { city: canonicalCity(provinceLead[2]), region: caProvince(provinceLead[1]) };
  }
  return null;
}

function isoCountrySuffix(text) {
  const match = String(text || "").match(/^(.*\S)\s+([A-Za-z]{2})$/);
  if (!match) return null;
  const code = match[2].toLowerCase();
  if (US_STATES.has(code) || CA_PROVINCES.has(code) || !COUNTRY_BY_CODE[code]) return null;
  return { head: match[1], country: { code: code.toUpperCase(), name: COUNTRY_BY_CODE[code] } };
}

function locationParts(location) {
  const decoded = loosenRemote(decodeLocation(location));
  const taken = takePostal(decoded);
  const withoutParen = taken.rest.replace(/\(([^)]*)\)/g, " ").replace(/\s+/g, " ").trim();
  const extras = [...taken.rest.matchAll(/\(([^)]*)\)/g)].map((match) => match[1].trim()).filter(Boolean);
  const normalized = withoutParen.replace(/\s[-–—]\s/g, ", ");
  let pieces = normalized.split(/[,|·•]/).map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (pieces.length === 1 && pieces[0] === normalized) {
    const stateHit = embeddedState(normalized);
    if (stateHit) pieces = [stateHit.city, stateHit.region];
    else {
      const iso = isoCountrySuffix(normalized);
      const suffix = iso ? null : countryAtEnd(normalized);
      if (iso) {
        const city = cityFromHead(iso.head, iso.country);
        pieces = city ? [city, iso.country.name] : [iso.head, iso.country.name];
      } else if (suffix && suffix.words < normalized.split(/\s+/).length) {
        const head = normalized.split(/\s+/).slice(0, -suffix.words).join(" ");
        const city = cityFromHead(head, suffix.country);
        pieces = city ? [city, suffix.phrase] : [suffix.phrase];
      } else if (!suffix) {
        const city = cityFromHead(normalized, null);
        if (city) pieces = [city];
      }
    }
  } else {
    pieces = pieces.flatMap((part) => {
      const stateHit = embeddedState(part);
      return stateHit ? [stateHit.city, stateHit.region] : [part];
    });
  }
  return { postal: taken.code, parts: [...pieces, ...extras], raw: decoded };
}

function rememberCountry(countries, country) {
  if (!country?.code) return;
  if (!countries.some((item) => item.code === country.code)) countries.push(country);
}

function applyState(code, region, regionName, countries) {
  if (!code) return { region, regionName };
  const name = US_NAME_BY_CODE[code] || CA_NAME_BY_CODE[code] || code;
  const nextRegion = region || code;
  const nextName = regionName || name;
  if (US_NAME_BY_CODE[code]) rememberCountry(countries, { code: "US", name: "United States" });
  if (CA_NAME_BY_CODE[code]) rememberCountry(countries, { code: "CA", name: "Canada" });
  return { region: nextRegion, regionName: nextName };
}

function postalAddress(location, options = {}) {
  const company = fold(options.company || "");
  const parsed = locationParts(location);
  let { postal, parts } = parsed;
  const raw = parsed.raw || "";
  let street = "";
  let region = "";
  let regionName = "";
  const countries = [];
  const cityTokens = [];
  const deferred = [];
  let broadRegion = "";

  for (const part of parts) {
    if (!part || REMOTE_ONLY.test(part)) continue;
    if (company && fold(part) === company && lookupPlace(part)?.kind !== "city") continue;
    if (!broadRegion && BROAD_REGIONS[fold(part)]) broadRegion = BROAD_REGIONS[fold(part)];
    const embedded = knownCity(part);
    if (embedded && fold(part) !== fold(embedded.city)) {
      cityTokens.push({ name: embedded.city, country: embedded.country, known: true });
    }
    const namedState = stateInText(part);
    const leadState = leadingStateCode(part);
    if (namedState || leadState) {
      const applied = applyState(leadState || namedState, region, regionName, countries);
      region = applied.region;
      regionName = applied.regionName;
    }
    if (FACILITY.test(part) || (embedded && fold(part) !== fold(embedded.city))) {
      const trail = part.match(/\b([A-Z]{2})$/);
      const state = trail && usStateCode(trail[1]);
      if (state) {
        const applied = applyState(state, region, regionName, countries);
        region = applied.region;
        regionName = applied.regionName;
      }
      const innerStreet = streetInside(part);
      if (innerStreet && !street) street = innerStreet;
      continue;
    }
    const streetHit = streetOf(part) || streetInside(part);
    if (streetHit && !street) {
      street = streetHit;
      continue;
    }
    const state = usStateCode(part);
    if (state) {
      region = region || state;
      regionName = regionName || US_NAME_BY_CODE[state] || state;
      rememberCountry(countries, { code: "US", name: "United States" });
      continue;
    }
    const province = caProvince(part);
    if (province && /^[A-Z]{2}$/.test(province)) {
      region = region || province;
      regionName = regionName || CA_NAME_BY_CODE[province] || province;
      rememberCountry(countries, { code: "CA", name: "Canada" });
      continue;
    }
    const stateName = US_STATE_NAME[fold(part)];
    const provinceName = CA_PROVINCE_NAME[fold(part)];
    const asCountry = countryFrom(part);
    if ((stateName || provinceName) && asCountry && fold(part) === "georgia") {
      deferred.push(part);
      continue;
    }
    if (stateName || provinceName) {
      region = region || stateName || provinceName;
      regionName = regionName || part.replace(/\s+/g, " ").trim().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
      if (stateName) rememberCountry(countries, { code: "US", name: "United States" });
      if (provinceName) rememberCountry(countries, { code: "CA", name: "Canada" });
      continue;
    }
    if (asCountry) {
      rememberCountry(countries, asCountry);
      continue;
    }
    const city = lookupPlace(part);
    if (city?.kind === "city") {
      cityTokens.push({ name: city.city, country: city.country, known: true });
      continue;
    }
    if (/^[A-Z]{2,3}$/.test(part) && !region) {
      region = part;
      regionName = regionName || part;
      continue;
    }
    if (plausibleCity(part)) cityTokens.push({ name: canonicalCity(part), known: false });
  }

  const usCity = cityTokens.some((token) => token.known && fold(token.country) === "united states");
  for (const part of deferred) {
    if (usCity || region) {
      region = region || "GA";
      regionName = regionName || "Georgia";
      rememberCountry(countries, { code: "US", name: "United States" });
    } else {
      rememberCountry(countries, countryFrom(part));
    }
  }

  const anchored = countries.length > 0 || Boolean(region);
  const usable = cityTokens.filter((token) => token.known || anchored);
  const chosen = usable.find((token) => token.known) || usable[0] || null;
  if (chosen?.known && !countries.length && !region && chosen.country) {
    rememberCountry(countries, countryFrom(chosen.country));
  }
  const extra = usable.filter((token) => token !== chosen);
  if (!region && extra.length === 1 && !extra[0].known) {
    region = extra[0].name;
    regionName = regionName || extra[0].name;
  }

  const country = countries[countries.length - 1] || null;
  let postalCode = postal;
  if (!postalCode && country?.code === "AU") {
    const match = raw.match(/\b(\d{4})\b/);
    if (match) postalCode = match[1];
  }
  const address = { "@type": "PostalAddress" };
  if (street) address.streetAddress = street;
  if (chosen) address.addressLocality = chosen.name;
  if (region && (chosen || country || street)) address.addressRegion = region;
  if (postalCode && (chosen || country || region || street)) address.postalCode = postalCode;
  if (country?.code) address.addressCountry = country.code;

  const requirements = [];
  if (broadRegion && !countries.length && !(regionName && (US_NAME_BY_CODE[region] || CA_NAME_BY_CODE[region]))) {
    requirements.push({ "@type": "AdministrativeArea", name: broadRegion });
  } else if (regionName && (US_NAME_BY_CODE[region] || CA_NAME_BY_CODE[region])) {
    requirements.push({ "@type": "AdministrativeArea", name: regionName });
  } else {
    for (const item of countries) requirements.push({ "@type": "Country", name: item.name });
  }
  if (Object.keys(address).length === 1 && !requirements.length) return null;
  return {
    address: Object.keys(address).length > 1 ? address : null,
    countryName: country?.name || "",
    requirements,
  };
}

const PLACEHOLDER = /^(unknown|n\/a|na|tbd|not specified|-+|none)$/i;

function jobLocationFor(job = {}) {
  const raw = decodeLocation(job.location);
  const located = raw ? postalAddress(raw, { company: job.company }) : null;
  const address = { "@type": "PostalAddress" };
  if (located?.address) {
    for (const [key, value] of Object.entries(located.address)) {
      if (key !== "@type" && value) address[key] = value;
    }
  }
  const bareRemote = REMOTE_ONLY.test(raw);
  const countryOnly = Boolean(address.addressCountry) && !address.addressLocality && !address.addressRegion && !address.streetAddress && !address.postalCode;
  const requirementOnly = !address.addressLocality && !address.streetAddress && !address.addressCountry && !address.addressRegion && Boolean(located?.requirements?.length);
  if (!job.remote && !address.addressLocality && !address.streetAddress && raw && !PLACEHOLDER.test(raw) && !bareRemote && !countryOnly && !requirementOnly) {
    address.streetAddress = raw;
  }
  const useful = Boolean(address.addressLocality || address.streetAddress || address.addressCountry || address.addressRegion || address.postalCode);
  if (!useful) return { place: null, located };
  const place = { "@type": "Place", address };
  if (raw && !bareRemote && !countryOnly) place.name = raw;
  return { place, located };
}

function rememberUnique(list, item, keyFn) {
  const key = keyFn(item);
  if (!key || list.some((entry) => keyFn(entry) === key)) return;
  list.push(item);
}

function applicantRequirements(location) {
  const raw = decodeLocation(location).replace(/\s*[-–—/]+\s*/g, ", ");
  if (!raw || REMOTE_ONLY.test(raw)) return [];
  const countries = [];
  const areas = [];
  const addCountry = (country) => {
    if (!country?.code || !country.name) return;
    rememberUnique(countries, { "@type": "Country", name: country.name }, (item) => item.name);
  };
  const addArea = (name) => {
    const value = String(name || "").trim();
    if (!value) return;
    rememberUnique(areas, { "@type": "AdministrativeArea", name: value }, (item) => item.name);
  };
  const hay = ` ${fold(raw)} `;
  let usSignal = false;

  for (const name of STATE_NAMES) {
    if (name === "georgia") continue;
    if (!hay.includes(` ${name} `)) continue;
    addArea(name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()));
    addCountry({ code: "US", name: "United States" });
    usSignal = true;
  }
  for (const [name, code] of Object.entries(CA_PROVINCE_NAME)) {
    if (!hay.includes(` ${name} `)) continue;
    addArea(name.replace(/\b[a-z]/g, (letter) => letter.toUpperCase()));
    addCountry({ code: "CA", name: "Canada" });
  }
  for (const phrase of countryPhrases()) {
    if (!hay.includes(` ${phrase.key} `)) continue;
    if (phrase.key === "georgia" && usSignal) {
      addArea("Georgia");
      addCountry({ code: "US", name: "United States" });
      continue;
    }
    if (phrase.key === "georgia") {
      addCountry({ code: "GE", name: "Georgia" });
      continue;
    }
    addCountry({ code: phrase.code, name: phrase.name });
  }

  const parts = raw.split(/[,;|·•]|\s+-\s+|\s+or\s+|\s+and\s+|\//i).map((part) => part.replace(/[()]/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  for (const part of parts) {
    if (!part || REMOTE_ONLY.test(part) || /^(location|only|hybrid|anywhere|worldwide)$/i.test(part)) continue;
    const state = usStateCode(part);
    if (state) {
      addArea(US_NAME_BY_CODE[state] || state);
      addCountry({ code: "US", name: "United States" });
      usSignal = true;
      continue;
    }
    const province = caProvince(part);
    if (province && /^[A-Z]{2}$/.test(province)) {
      addArea(CA_NAME_BY_CODE[province] || province);
      addCountry({ code: "CA", name: "Canada" });
      continue;
    }
    const namedState = US_STATE_NAME[fold(part)];
    if (namedState && fold(part) !== "georgia") {
      addArea(US_NAME_BY_CODE[namedState] || part);
      addCountry({ code: "US", name: "United States" });
      usSignal = true;
      continue;
    }
    const country = countryFrom(part);
    if (country && fold(part) !== "georgia") addCountry(country);
  }
  for (const match of raw.matchAll(/\b([A-Z]{2})\b/g)) {
    const code = match[1];
    if (code === "US" || code === "UK") {
      addCountry(countryFrom(code));
      if (code === "US") usSignal = true;
      continue;
    }
    const state = usStateCode(code);
    if (state) {
      addArea(US_NAME_BY_CODE[state] || state);
      addCountry({ code: "US", name: "United States" });
      usSignal = true;
      continue;
    }
    const province = caProvince(code);
    if (province && /^[A-Z]{2}$/.test(province)) {
      addArea(CA_NAME_BY_CODE[province] || province);
      addCountry({ code: "CA", name: "Canada" });
    }
  }
  if (/\bgeorgia\b/i.test(raw)) {
    if (usSignal) {
      addArea("Georgia");
      addCountry({ code: "US", name: "United States" });
    } else if (!countries.some((item) => item.name === "Georgia")) {
      addCountry({ code: "GE", name: "Georgia" });
    }
  }
  if (!countries.length) {
    const city = knownCity(raw);
    if (city?.country) addCountry(countryFrom(city.country));
  }
  if (!countries.length && !areas.length) {
    if (hay.includes(" latin america ") || /\blatam\b/i.test(raw)) addArea("Latin America");
    else if (/\bemea\b/i.test(raw)) addArea("EMEA");
    else if (/\bapac\b/i.test(raw) || hay.includes(" asia pacific ")) addArea("APAC");
    else if (/\beurope\b/i.test(raw)) addArea("Europe");
  } else if (hay.includes(" latin america ") || /\blatam\b/i.test(raw)) {
    if (!countries.length) addArea("Latin America");
  }
  return [...countries, ...areas];
}

module.exports = {
  employmentTypeFor,
  baseSalaryFor,
  postalAddress,
  jobLocationFor,
  applicantRequirements,
};
