// Remove remnants left by older crawls that replaced encoded angle brackets
// and quotes with spaces, e.g. "p Toast creates… /p h2 Who we are /h2".
// Only lowercase, standalone tokens that look like HTML remnants are removed.

const TAGS = new Set([
  "p", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6",
  "strong", "b", "em", "i", "u", "s", "ul", "ol", "li",
  "br", "hr", "a", "article", "section", "header", "footer", "nav", "main", "aside",
  "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption",
  "font", "blockquote", "pre", "code", "sub", "sup", "small", "img", "center",
  "dl", "dt", "dd", "strike", "del", "ins", "mark", "figure", "figcaption",
  "html", "body", "label", "abbr",
]);

// Tags that rarely occur as ordinary words. Ambiguous ones need a matching
// closing remnant or HTML attributes.
const DISTINCT = new Set([
  "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li",
  "br", "hr", "tr", "td", "th", "thead", "tbody", "tfoot", "blockquote",
  "span", "html", "img", "font",
]);
const AMBIGUOUS_CLOSERS = new Set([
  "a", "b", "i", "u", "s", "em", "main", "small", "code", "pre", "mark",
  "body", "label", "del", "ins", "cite", "q", "header", "footer", "nav",
  "section", "article", "table", "sub", "sup", "center", "strong", "span",
]);
const ATTR = /^(class|style|id|href|src|target|rel|dir|lang|role|align|valign|width|height|colspan|rowspan|alt|title|start|type|color|face|size|border|cellpadding|cellspacing|data-[\w-]+|aria-[\w-]+)=(.*)$/;
const DISTINCT_ATTR = /^(class|style|id|href|src|dir|data-[\w-]+|aria-[\w-]+)=/;
// Words that are also used in ordinary prose need stronger evidence at the start.
const INITIAL_AMBIGUOUS = new Set(["span", "font", "html", "hr", "tr", "ol", "blockquote", "img"]);
const CSS_SINGLE = /^(?:color|background|font|margin|padding|display|width|height|float|clear|content|opacity|filter|cursor|visibility|position|top|left|right|bottom|transform|transition|animation|outline|border|gap|quotes|direction|unicode-bidi):$/;

const ENTITIES = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—",
  bull: "•", middot: "·", hellip: "…", copy: "©", reg: "®", trade: "™",
};

const ENTITY_NAMES = Object.keys(ENTITIES).filter((name) => name !== "lt" && name !== "gt").join("|");
const ENTITY_RE = new RegExp("(?:nbsp;|(?<![A-Za-z])(?:" + ENTITY_NAMES + ");)");
const ENTITY_REPLACE = new RegExp("(?:(?<![A-Za-z])(" + ENTITY_NAMES + ");|(nbsp);)", "g");

function closer(token) {
  if (!token || token[0] !== "/") return null;
  const name = token.slice(1);
  return TAGS.has(name) ? name : null;
}

function hasAttributes(tokens, i) {
  return TAGS.has(tokens[i]) && !!tokens[i + 1] && ATTR.test(tokens[i + 1]);
}

// Consume attributes whose surrounding quotes were lost.
function attributeEnd(tokens, start) {
  let i = start;
  while (i < tokens.length) {
    const m = tokens[i].match(ATTR);
    if (!m) break;
    const name = m[1];
    const inline = m[2];
    i++;

    if (inline) {
      const quote = inline[0];
      if ((quote === '"' || quote === "'") && !(inline.length > 1 && inline.endsWith(quote))) {
        while (i < tokens.length) {
          const done = tokens[i].endsWith(quote);
          i++;
          if (done) break;
        }
      } else if (name === "style") {
        // Unquoted inline style, possibly continuing into later declarations.
        i = styleEnd(tokens, i);
      }
      continue;
    }

    if (i >= tokens.length) break;
    if (ATTR.test(tokens[i])) continue; // empty attribute value

    if (name === "style") {
      i = styleEnd(tokens, i);
      continue;
    }

    if (name === "data-pm-slice") {
      // ProseMirror stores this value as three space-separated parts: 1 1 []
      if (/^\d+$/.test(tokens[i]) && i + 2 < tokens.length && /^\d+$/.test(tokens[i + 1])) {
        i += 3;
        continue;
      }
    }

    // A following block tag means the attribute was empty.
    if (closer(tokens[i])) continue;

    const first = tokens[i];
    i++;

    if (name === "class") {
      while (i < tokens.length && additionalClass(tokens, i)) i++;
    } else if (name === "rel") {
      while (i < tokens.length && /^(?:noopener|noreferrer|nofollow|ugc|sponsored|external)$/.test(tokens[i])) i++;
    }
  }
  return i;
}

function additionalClass(tokens, i) {
  const t = tokens[i];
  if (ATTR.test(t) || closer(t) || TAGS.has(t)) return false;
  if (/^[\p{So}][\w\p{So}-]*$/u.test(t)) return true;
  // CSS identifiers commonly contain hyphens, underscores or digits.
  if (/^[a-z_][a-z0-9_]*[-_][a-z0-9_-]*$/.test(t)) return true;
  if (/^[a-z]+\d[a-z0-9_-]*$/.test(t)) return true;
  return false;
}

function isCssProperty(token) {
  return !!token && (CSS_SINGLE.test(token) || (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+:$/.test(token)));
}

function styleEnd(tokens, start) {
  let i = start;
  while (i < tokens.length) {
    if (!isCssProperty(tokens[i])) break;
    let j = i + 1;
    let terminated = false;
    let depth = 0;
    // A CSS value is short; never run through another tag remnant.
    for (; j < tokens.length && j <= i + 16; j++) {
      const t = tokens[j];
      if (closer(t) || (TAGS.has(t) && hasAttributes(tokens, j))) break;
      if (j > i + 1 && isCssProperty(t)) break;
      for (const ch of t) {
        if (ch === "(") depth++;
        if (ch === ")") depth--;
      }
      if (t.endsWith(";") && depth <= 0) {
        j++;
        terminated = true;
        break;
      }
    }
    if (terminated) {
      i = j;
      continue;
    }
    // Truncated at the end of a stored description.
    if (j >= tokens.length) {
      let end = i + 1;
      while (end < tokens.length && /^[a-z0-9#.,%()'"! -]+$/i.test(tokens[end]) &&
             !/^[A-Z]/.test(tokens[end])) end++;
      return end;
    }
    // Last declaration without a semicolon: consume only a single value.
    if (i + 1 < tokens.length && !closer(tokens[i + 1]) && !TAGS.has(tokens[i + 1])) {
      i += 2;
    } else {
      i += 1;
    }
    break;
  }
  return i;
}

function removeDescriptionRemnants(value) {
  const original = String(value ?? "");
  if (!original) return original;
  const tokens = original.trim().split(/\s+/);
  const n = tokens.length;
  const remove = new Array(n).fill(false);
  const replace = new Map();

  // Find unambiguous evidence before treating short words as tags.
  let evidence = false;
  for (let i = 0; i < n; i++) {
    const c = closer(tokens[i]);
    if (c && !AMBIGUOUS_CLOSERS.has(c)) evidence = true;
    if (c && AMBIGUOUS_CLOSERS.has(c)) {
      // Strong evidence: an earlier same-name opener, especially adjacent to
      // another structural marker.
      if (tokens.slice(0, i).includes(c)) evidence = true;
    }
    if (TAGS.has(tokens[i]) && tokens[i + 1] && DISTINCT_ATTR.test(tokens[i + 1])) {
      if (!["a", "i", "b", "s", "u"].includes(tokens[i]) || /^(href|class|style|data-)/.test(tokens[i + 1])) evidence = true;
    }
  }

  const first = tokens[0];
  const initial =
    DISTINCT.has(first) &&
    n > 1 &&
    (evidence ||
      (!INITIAL_AMBIGUOUS.has(first) &&
        (TAGS.has(tokens[1]) && DISTINCT.has(tokens[1]) ||
          /^\p{Lu}/u.test(tokens[1]) ||
          /^["“'‘\[¿¡]\p{Lu}/u.test(tokens[1]))));
  if (initial) evidence = true;
  if (!evidence) return original;

  function markOpen(i) {
    remove[i] = true;
    let end = i + 1;
    if (hasAttributes(tokens, i)) {
      end = attributeEnd(tokens, i + 1);
      for (let k = i + 1; k < end; k++) remove[k] = true;
    }
    return end;
  }

  // Mark attributed tags and closing tags.
  for (let i = 0; i < n; i++) {
    const c = closer(tokens[i]);
    if (c) {
      if (!AMBIGUOUS_CLOSERS.has(c)) {
        remove[i] = true;
      } else {
        const hasOpen = tokens.slice(0, i).some((t) => t === c);
        const adjacent =
          (i > 0 && (closer(tokens[i - 1]) || (remove[i - 1] && tokens[i - 1] === c))) ||
          (i + 1 < n && closer(tokens[i + 1]));
        if (hasOpen && (adjacent || ["strong", "span", "em", "a", "b", "i", "u"].includes(c))) remove[i] = true;
      }
      continue;
    }
    if (TAGS.has(tokens[i]) && tokens[i + 1] && DISTINCT_ATTR.test(tokens[i + 1])) {
      if (["a", "i", "b", "s", "u"].includes(tokens[i]) && !/^(href|class|style|data-)/.test(tokens[i + 1])) continue;
      i = markOpen(i) - 1;
    }
  }

  // Match each closing remnant to an earlier opening remnant, stopping at
  // block boundaries for inline tags.
  const blocks = new Set(["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol"]);
  const inline = new Set(["strong", "span", "em", "a", "b", "i", "u", "s"]);
  const matched = new Set();
  for (let i = 0; i < n; i++) {
    const c = closer(tokens[i]);
    if (!c || !remove[i]) continue;
    let nearest = -1;
    let structural = -1;
    for (let k = i - 1; k >= 0; k--) {
      const boundary = closer(tokens[k]);
      if (boundary && remove[k] && (boundary === c || (inline.has(c) && blocks.has(boundary)))) break;
      if (tokens[k] === c && !matched.has(k)) {
        if (nearest < 0) nearest = k;
        const previous = tokens[k - 1];
        const afterTag =
          previous !== undefined &&
          (remove[k - 1] || DISTINCT.has(previous) ||
            (["strong", "em", "article", "section"].includes(previous) &&
              (k - 1 === 0 || remove[k - 2] || DISTINCT.has(tokens[k - 3]))));
        if (remove[k] || k === 0 || afterTag) {
          structural = k;
          break;
        }
        if (!inline.has(c)) break;
      }
    }
    const found = structural >= 0 ? structural : nearest;
    if (found < 0) {
      if (inline.has(c) && ["a", "b", "i", "u", "s", "em"].includes(c)) remove[i] = false;
      continue;
    }
    if (["a", "i", "s", "u", "b"].includes(c) && structural < 0) {
      remove[i] = false;
      continue;
    }
    markOpen(found);
    matched.add(found);
  }

  // Forward pass: leading tags and tags directly following confirmed remnants.
  let boundary = true;
  for (let i = 0; i < n; i++) {
    const t = tokens[i];
    if (remove[i]) {
      boundary = true;
      continue;
    }

    if (TAGS.has(t)) {
      const next = i + 1 < n ? tokens[i + 1] : "";
      let drop = false;
      if (DISTINCT.has(t)) {
        if (i === 0) drop = initial;
        else if (boundary) drop = true;
      }
      // A wrapper such as "article h3 ..." directly after another remnant.
      if (!drop && boundary && ["article", "section"].includes(t) && DISTINCT.has(next)) drop = true;
      if (!drop && boundary && t === "strong" && tokens.slice(i + 1).every((rest) => rest === "br" || rest === "hr")) drop = true;
      // Inline formatting tags directly after a markup boundary.
      if (!drop && boundary && ["strong", "em", "b", "i", "u", "article", "section"].includes(t)) {
        const laterClose = tokens.slice(i + 1).some((x) => x === "/" + t);
        const earlierClose = tokens.slice(0, i).includes("/" + t);
        if (laterClose || (["strong", "em"].includes(t) && (i === n - 1 || /^[\p{Lu}]/u.test(next)))) drop = true;
        if (t === "em" && !laterClose && !earlierClose) drop = false;
      }
      // Line breaks are self-contained.
      if (!drop && (t === "br" || t === "hr")) {
        if ((i + 1 < n && (tokens[i + 1] === t || remove[i + 1])) || (i > 0 && /[.:!?]$/.test(tokens[i - 1]))) drop = true;
        if (t === "br" && i + 1 < n && /^[\p{Lu}]/u.test(next)) drop = true;
      }
      // A distinctive tag right before its own closing remnant.
      if (!drop && closer(next) === t && remove[i + 1]) drop = true;
      // Some paragraphs lose the preceding closing remnant; a lowercase "p"
      // after sentence punctuation is still distinctive within a marked-up job.
      if (!drop && ["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol"].includes(t) && i > 0 && /[.!?:;]$/.test(tokens[i - 1])) drop = true;
      if (drop && !(i === 0 && !initial)) {
        const end = markOpen(i);
        i = end - 1;
        boundary = true;
        continue;
      }
    }

    // Double-encoded entities lost only their ampersand: "nbsp;Toast", "A amp;C".
    if (t.includes(";") && ENTITY_RE.test(t)) {
      const decoded = t.replace(ENTITY_REPLACE, (_, name, nbsp) => ENTITIES[name || nbsp]).trim();
      if (!decoded) remove[i] = true;
      else replace.set(i, decoded);
      boundary = boundary && remove[i];
      continue;
    }
    // A stored description may end in the middle of an opening tag's attributes.
    if (i === n - 1 && boundary && /^(?:class|style|id|href|dir|data-[\w-]+|aria-[\w-]+)=?$/.test(t)) {
      remove[i] = true;
      continue;
    }
    // Truncated closing tag at the very end: "... /str", "... /h".
    if (i === n - 1 && /^\/[a-z][a-z0-9]*$/.test(t)) {
      const prefix = t.slice(1);
      if ([...TAGS].some((tag) => tag.startsWith(prefix))) {
        remove[i] = true;
        continue;
      }
    }
    boundary = false;
  }

  // Second forward pass handles sequences revealed by later removals, notably
  // line breaks followed by another opening tag.
  for (let i = 1; i < n; i++) {
    if (remove[i] || !remove[i - 1]) continue;
    const t = tokens[i];
    if (DISTINCT.has(t)) {
      const end = markOpen(i);
      i = end - 1;
    }
  }

  if (!remove.some(Boolean) && replace.size === 0) return original;
  const out = [];
  for (let i = 0; i < n; i++) {
    if (remove[i]) continue;
    out.push(replace.has(i) ? replace.get(i) : tokens[i]);
  }
  return out.join(" ").trim();
}

module.exports = { removeDescriptionRemnants };
