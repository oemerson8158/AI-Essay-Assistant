///////////////////////////////////////////////////////////////////////////
// citationFormatters.js
//  Pure functions that turn citation metadata into a formatted citation in
//  MLA 9, APA 7, Chicago (notes-bibliography, 18th ed.), or Harvard (Cite
//  Them Right style) (Architecture 7.10, Build Plan 8.1). No AI, no network,
//  no page: metadata in, text out. Everything a student sees as a citation
//  comes from here, so a model can never rewrite one.
//
//  Metadata (see citationLookup.js for how it is made and checked):
//    {
//      sourceType: "web" | "news" | "journal",
//      title, containerTitle (website, newspaper, or journal), publisher,
//      authors: [{ first, last } | { org }],
//      date: { year, month, day }          (numbers or "", partial is fine)
//      accessDate: { year, month, day },
//      volume, issue, pages, doi, url
//    }
//
//  Two kinds of output:
//    formatReference(meta, style)          the full entry for the Works
//                                          Cited / Reference list / Bibliography
//    formatInText(meta, style, { page })   the short form: a parenthetical
//                                          citation (MLA, APA, Harvard) or a
//                                          short footnote (Chicago)
//  Each returns { parts: [{ text, italic }], text, html } so the screen can
//  show italics and Copy can put both plain and rich text on the clipboard.
//
//  Capitalization of titles is NOT changed: a program can't tell a proper
//  noun from a common word, so styleNotes() reminds the student to check.
//
//  Verified against Purdue OWL (MLA 9, APA 7, Chicago 18) and Cite Them
//  Right (Harvard). Harvard in-text citations put a comma after the author
//  ("Smith, 2020, p. 5"); set HARVARD_INTEXT_COMMA to false for "Smith 2020".
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const HARVARD_INTEXT_COMMA = true;

const STYLES = Object.freeze([
  { id: "mla", name: "MLA 9" },
  { id: "apa", name: "APA 7" },
  { id: "chicago", name: "Chicago" },
  { id: "harvard", name: "Harvard" }
]);

const SOURCE_TYPES = Object.freeze([
  { id: "web", name: "Web page" },
  { id: "news", name: "News or magazine article" },
  { id: "journal", name: "Journal article" }
]);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MLA_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

const EN_DASH = "\u2013";

///////////////////////////////////////////////////////////////////////////
// Small helpers
///////////////////////////////////////////////////////////////////////////

const str = value => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
const plain = text => ({ text, italic: false });
const ital = text => ({ text, italic: true });

///////////////////////////////////////////////////////////////////////////
//  Function: finish
//  Inputs: parts ([{ text, italic }])
//  Outputs: { parts, text, html } with empty parts dropped, neighbors that
//    share italics merged, and the whole thing trimmed
///////////////////////////////////////////////////////////////////////////
function finish(parts) {
  const merged = [];
  parts.filter(p => p && p.text !== "").forEach(p => {
    const last = merged[merged.length - 1];
    if (last && last.italic === p.italic) last.text += p.text;
    else merged.push({ text: p.text, italic: p.italic });
  });
  if (merged.length) {
    merged[0].text = merged[0].text.replace(/^\s+/, "");
    merged[merged.length - 1].text = merged[merged.length - 1].text.replace(/\s+$/, "");
  }
  const text = merged.map(p => p.text).join("");
  const escape = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = merged.map(p => (p.italic ? `<i>${escape(p.text)}</i>` : escape(p.text))).join("");
  return { parts: merged, text, html };
}

// The last character of a list of parts.
function lastChar(parts) {
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].text) return parts[i].text.slice(-1);
  }
  return "";
}

// Append a period unless the entry already ends in sentence punctuation.
function endWithPeriod(parts) {
  return /[.!?]/.test(lastChar(parts)) ? parts : [...parts, plain(".")];
}

// Join groups of parts with a separator in between (skipping empty groups).
function joinParts(groups, separator) {
  const out = [];
  groups.filter(g => g && g.length && g.some(p => p.text)).forEach((g, i) => {
    if (i > 0) out.push(plain(separator));
    out.push(...g);
  });
  return out;
}

const hasText = parts => parts && parts.some(p => p.text);

///////////////////////////////////////////////////////////////////////////
// Dates
///////////////////////////////////////////////////////////////////////////

function cleanDate(d) {
  const year = d && /^\d{4}$/.test(String(d.year)) ? Number(d.year) : null;
  const month = year && d && Number.isInteger(Number(d.month)) && d.month !== "" && Number(d.month) >= 1 && Number(d.month) <= 12 ? Number(d.month) : null;
  const day = month && d && d.day !== "" && Number.isInteger(Number(d.day)) && Number(d.day) >= 1 && Number(d.day) <= 31 ? Number(d.day) : null;
  return { year, month, day };
}

// Journal articles are dated by year only, in every style: a Crossref or
// page date is often an online-first date, not the issue's date.
function pubDate(meta) {
  const d = cleanDate(meta.date);
  return meta.sourceType === "journal" ? { year: d.year, month: null, day: null } : d;
}

function mlaDate(d) {
  if (!d.year) return "";
  if (!d.month) return String(d.year);
  return `${d.day ? d.day + " " : ""}${MLA_MONTHS[d.month - 1]} ${d.year}`;
}

function chicagoDate(d) {
  if (!d.year) return "";
  if (!d.month) return String(d.year);
  return `${MONTHS[d.month - 1]} ${d.day ? d.day + ", " : ""}${d.year}`;
}

// "5 March 2021" (Harvard access dates)
function dmyDate(d) {
  if (!d.year) return "";
  if (!d.month) return String(d.year);
  return `${d.day ? d.day + " " : ""}${MONTHS[d.month - 1]} ${d.year}`;
}

// APA: (2021, March 5)
function apaDateInner(d) {
  if (!d.year) return "n.d.";
  if (!d.month) return String(d.year);
  return `${d.year}, ${MONTHS[d.month - 1]}${d.day ? " " + d.day : ""}`;
}

///////////////////////////////////////////////////////////////////////////
// Pages
///////////////////////////////////////////////////////////////////////////

// "595-600", "595 - 600", "595\u2013600" -> { start, end } or null
function splitRange(pages) {
  const m = /^(\w+)\s*[-\u2010-\u2015\u2212]\s*(\w+)$/.exec(str(pages));
  return m ? { start: m[1], end: m[2] } : null;
}

// MLA drops the repeated leading digits of the second number but keeps at
// least two digits: 225-50, 173-96, 595-600.
function mlaRange(pages) {
  const r = splitRange(pages);
  if (!r) return str(pages);
  if (!/^\d+$/.test(r.start) || !/^\d+$/.test(r.end) || r.start.length !== r.end.length) return `${r.start}-${r.end}`;
  let i = 0;
  while (i < r.start.length - 2 && r.start[i] === r.end[i]) i++;
  return `${r.start}-${r.end.slice(i)}`;
}

// Chicago (CMOS 9.61): under 100 or a multiple of 100, all digits; if the
// hundreds change, all digits; if 01 to 09, only the changed part; otherwise
// two digits (321-28).
function chicagoRange(pages) {
  const r = splitRange(pages);
  if (!r) return str(pages);
  if (!/^\d+$/.test(r.start) || !/^\d+$/.test(r.end)) return `${r.start}${EN_DASH}${r.end}`;
  const a = Number(r.start);
  const b = Number(r.end);
  let end = r.end;
  if (a >= 100 && a % 100 !== 0 && b > a && Math.floor(a / 100) === Math.floor(b / 100)) {
    if (a % 100 < 10) {
      let i = 0;
      while (i < r.end.length - 1 && r.start[i] === r.end[i]) i++;
      end = r.end.slice(i);
    } else {
      end = r.end.slice(-2);
    }
  }
  return `${r.start}${EN_DASH}${end}`;
}

// APA and Harvard: the full range with an en dash.
function fullRange(pages) {
  const r = splitRange(pages);
  return r ? `${r.start}${EN_DASH}${r.end}` : str(pages);
}

// A student's page box ("5", "5-7", "par. 3") -> { label, isRange, text }
function readLocator(page) {
  const text = str(page);
  if (!text) return null;
  const range = splitRange(text);
  if (range && /^\d+$/.test(range.start) && /^\d+$/.test(range.end)) return { kind: "range", start: range.start, end: range.end };
  if (/^\d+$/.test(text)) return { kind: "page", value: text };
  return { kind: "other", value: text }; // "par. 3", "section 2"
}

function pLabel(loc) {
  if (loc.kind === "page") return `p. ${loc.value}`;
  if (loc.kind === "range") return `pp. ${loc.start}${EN_DASH}${loc.end}`;
  return loc.value;
}

///////////////////////////////////////////////////////////////////////////
// Authors and titles
///////////////////////////////////////////////////////////////////////////

function readAuthors(meta) {
  return (Array.isArray(meta.authors) ? meta.authors : [])
    .map(a => {
      if (a && str(a.org)) return { org: str(a.org) };
      if (a && (str(a.last) || str(a.first))) return { last: str(a.last), first: str(a.first) };
      return null;
    })
    .filter(Boolean);
}

const isOrg = a => !!a.org;
const lastNameOf = a => (isOrg(a) ? a.org : a.last || a.first);
const firstLast = a => (isOrg(a) ? a.org : [a.first, a.last].filter(Boolean).join(" "));
const lastFirst = a => (isOrg(a) ? a.org : [a.last, a.first].filter(Boolean).join(", "));

// "Jane Q." -> "J. Q."   "Jean-Paul" -> "J.-P."   "J.K." -> "J. K."
function initials(first, { spaced = true } = {}) {
  const joined = str(first)
    .split(/\s+/)
    .filter(Boolean)
    .map(token => {
      if (/^([A-Za-z]\.)+$/.test(token)) return token.replace(/\./g, ". ").trim();
      return token
        .split("-")
        .filter(Boolean)
        .map(part => `${part[0].toUpperCase()}.`)
        .join("-");
    })
    .join(" ");
  return spaced ? joined : joined.replace(/\s+/g, "");
}

const apaName = a => (isOrg(a) ? a.org : [a.last, initials(a.first)].filter(Boolean).join(", "));
// Cite Them Right writes initials without spaces: Smith, J.A.
const harvardName = a => (isOrg(a) ? a.org : [a.last, initials(a.first, { spaced: false })].filter(Boolean).join(", "));

// A title with straight double quotes inside gets single quotes, since it
// will itself be put in double quotes.
function innerQuoted(title) {
  return str(title).replace(/["\u201c]([^"\u201d]*)["\u201d]/g, "\u2018$1\u2019");
}

///////////////////////////////////////////////////////////////////////////
//  Function: shortTitle
//  Inputs: title, maxWords (default 4)
//  Outputs: The title up to its first colon or question mark, cut to
//    maxWords words, without trailing punctuation. Used when there is no
//    author, and in Chicago short notes.
///////////////////////////////////////////////////////////////////////////
function shortTitle(title, maxWords = 4, keepWholeUpTo = maxWords) {
  const main = str(title).split(/[:\u2014]/)[0];
  const all = main.split(/\s+/).filter(Boolean);
  const words = (all.length <= keepWholeUpTo ? all : all.slice(0, maxWords)).join(" ");
  return words.replace(/[\s,;:.\-\u2013\u2014]+$/, "");
}

// MLA, APA, and Harvard shorten only a long title (more than six words) to
// its first four; Chicago always uses four words or fewer.
const shortForParenthetical = title => shortTitle(title, 4, 6);

const stripProtocol = url => str(url).replace(/^https?:\/\//i, "");

function doiUrl(doi) {
  const d = str(doi).replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, "");
  return d ? `https://doi.org/${d}` : "";
}

// Where to find the source: a DOI link for journals, otherwise the URL.
function locator(meta) {
  return doiUrl(meta.doi) || str(meta.url);
}

function titleOf(meta) {
  return str(meta.title) || "Untitled";
}

///////////////////////////////////////////////////////////////////////////
// MLA 9
///////////////////////////////////////////////////////////////////////////

function mlaAuthors(authors) {
  if (!authors.length) return "";
  if (authors.length === 1) return lastFirst(authors[0]);
  if (authors.length === 2) return `${lastFirst(authors[0])}, and ${firstLast(authors[1])}`;
  return `${lastFirst(authors[0])}, et al.`;
}

function mlaReference(meta) {
  const authors = readAuthors(meta);
  const d = pubDate(meta);
  const title = innerQuoted(titleOf(meta));
  const container = str(meta.containerTitle);
  const publisher = str(meta.publisher);

  const authorText = mlaAuthors(authors);
  const authorGroup = authorText ? endWithPeriod([plain(authorText)]) : [];

  const titleGroup = [plain(`\u201c${title}${/[.?!]$/.test(title) ? "" : "."}\u201d`)];

  // The container and everything after it, separated by commas.
  const elements = [];
  if (container) elements.push([ital(container)]);
  if (publisher && publisher.toLowerCase() !== container.toLowerCase()) elements.push([plain(publisher)]);

  if (meta.sourceType === "journal") {
    if (str(meta.volume)) elements.push([plain(`vol. ${str(meta.volume)}`)]);
    if (str(meta.issue)) elements.push([plain(`no. ${str(meta.issue)}`)]);
  }
  const date = mlaDate(d);
  if (date) elements.push([plain(date)]);
  if (meta.sourceType === "journal" && str(meta.pages)) {
    const pages = mlaRange(meta.pages);
    elements.push([plain(`${splitRange(meta.pages) ? "pp." : "p."} ${pages}`)]);
  }

  const place = str(meta.doi) ? doiUrl(meta.doi) : stripProtocol(meta.url);
  if (place) elements.push([plain(place)]);

  const body = endWithPeriod(joinParts(elements, ", "));

  const parts = [...authorGroup];
  if (parts.length) parts.push(plain(" "));
  parts.push(...titleGroup);
  if (hasText(body)) parts.push(plain(" "), ...body);

  // Optional access date: only for a source with no publication date.
  const access = cleanDate(meta.accessDate);
  if (!d.year && access.year && meta.sourceType !== "journal") {
    parts.push(plain(` Accessed ${mlaDate(access)}.`));
  }
  return finish(parts);
}

function mlaInText(meta, { page } = {}) {
  const authors = readAuthors(meta);
  const loc = readLocator(page);
  let who;
  let italicWho = false;

  if (authors.length === 0) {
    who = `\u201c${shortForParenthetical(innerQuoted(titleOf(meta)))}\u201d`;
  } else if (authors.length === 1) who = lastNameOf(authors[0]);
  else if (authors.length === 2) who = `${lastNameOf(authors[0])} and ${lastNameOf(authors[1])}`;
  else who = `${lastNameOf(authors[0])} et al.`;

  const where = loc ? ` ${loc.kind === "range" ? `${mlaRange(`${loc.start}-${loc.end}`)}` : loc.value}` : "";
  return finish([plain("("), italicWho ? ital(who) : plain(who), plain(`${where})`)]);
}

///////////////////////////////////////////////////////////////////////////
// APA 7
///////////////////////////////////////////////////////////////////////////

function apaAuthors(authors) {
  if (!authors.length) return "";
  const names = authors.map(apaName);
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]}, & ${names[1]}`;
  if (names.length <= 20) return `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`;
  return `${names.slice(0, 19).join(", ")}, . . . ${names[names.length - 1]}`;
}

function apaReference(meta) {
  const authors = readAuthors(meta);
  const d = pubDate(meta);
  const title = titleOf(meta);
  const container = str(meta.containerTitle);
  const publisher = str(meta.publisher);
  const date = `(${apaDateInner(d)})`;

  const authorText = apaAuthors(authors);
  const url = meta.sourceType === "journal" ? locator(meta) : (str(meta.doi) ? doiUrl(meta.doi) : str(meta.url));

  const sections = []; // each is a group of parts ending in a period (except the last)

  const sectionOf = (parts) => endWithPeriod(parts);

  if (meta.sourceType === "web") {
    // Author. (date). *Title*. Site Name. URL   (no author: *Title*. (date). ...)
    const site = container || publisher;
    const siteIsAuthor = site && authors.length === 1 && isOrg(authors[0]) && authors[0].org.toLowerCase() === site.toLowerCase();
    if (authorText) sections.push(sectionOf([plain(authorText)]), sectionOf([plain(date)]), sectionOf([ital(title)]));
    else sections.push(sectionOf([ital(title)]), sectionOf([plain(date)]));
    if (site && !siteIsAuthor) sections.push(sectionOf([plain(site)]));
  } else if (meta.sourceType === "news") {
    // Author. (date). Title. *Publication*. URL
    if (authorText) sections.push(sectionOf([plain(authorText)]), sectionOf([plain(date)]), sectionOf([plain(title)]));
    else sections.push(sectionOf([plain(title)]), sectionOf([plain(date)]));
    if (container) sections.push(sectionOf([ital(container)]));
  } else {
    // Authors. (Year). Title. *Journal, vol*(issue), pages. DOI
    if (authorText) sections.push(sectionOf([plain(authorText)]), sectionOf([plain(date)]), sectionOf([plain(title)]));
    else sections.push(sectionOf([plain(title)]), sectionOf([plain(date)]));

    const volume = str(meta.volume);
    const issue = str(meta.issue);
    const pages = str(meta.pages);
    const journal = [];
    if (container) {
      journal.push(ital(volume ? `${container}, ${volume}` : container));
      if (issue) journal.push(plain(`(${issue})`));
      if (pages) journal.push(plain(`, ${fullRange(pages)}`));
      sections.push(sectionOf(journal));
    } else if (pages) {
      sections.push(sectionOf([plain(fullRange(pages))]));
    }
  }

  const parts = [];
  sections.forEach((s, i) => { if (i > 0) parts.push(plain(" ")); parts.push(...s); });
  if (url) parts.push(plain(` ${url}`));
  return finish(parts);
}

function apaInText(meta, { page } = {}) {
  const authors = readAuthors(meta);
  const d = pubDate(meta);
  const year = d.year ? String(d.year) : "n.d.";
  const loc = readLocator(page);

  let who = [];
  if (authors.length === 0) {
    const t = shortForParenthetical(titleOf(meta));
    who = meta.sourceType === "web" ? [ital(t)] : [plain(`\u201c${innerQuoted(t)}\u201d`)];
    // The comma after a quoted title sits inside the quotation marks.
    if (meta.sourceType !== "web") who = [plain(`\u201c${innerQuoted(t)},\u201d`)];
  } else if (authors.length === 1) who = [plain(lastNameOf(authors[0]))];
  else if (authors.length === 2) who = [plain(`${lastNameOf(authors[0])} & ${lastNameOf(authors[1])}`)];
  else who = [plain(`${lastNameOf(authors[0])} et al.`)];

  const quotedTitle = authors.length === 0 && meta.sourceType !== "web";
  const tail = `${quotedTitle ? " " : ", "}${year}${loc ? `, ${pLabel(loc)}` : ""})`;
  return finish([plain("("), ...who, plain(tail)]);
}

///////////////////////////////////////////////////////////////////////////
// Chicago (notes-bibliography)
///////////////////////////////////////////////////////////////////////////

function chicagoAuthors(authors) {
  if (!authors.length) return "";
  if (authors.length === 1) return lastFirst(authors[0]);
  if (authors.length <= 6) {
    const rest = authors.slice(1).map(firstLast);
    const tail = rest.length === 1 ? `, and ${rest[0]}` : `, ${rest.slice(0, -1).join(", ")}, and ${rest[rest.length - 1]}`;
    return `${lastFirst(authors[0])}${tail}`;
  }
  return `${lastFirst(authors[0])}, ${firstLast(authors[1])}, ${firstLast(authors[2])}, et al.`;
}

function chicagoReference(meta) {
  const authors = readAuthors(meta);
  const d = pubDate(meta);
  const title = innerQuoted(titleOf(meta));
  const container = str(meta.containerTitle);
  const publisher = str(meta.publisher);
  const date = chicagoDate(d);
  const where = locator(meta);

  const authorText = chicagoAuthors(authors);
  const parts = [];
  if (authorText) parts.push(...endWithPeriod([plain(authorText)]), plain(" "));
  parts.push(plain(`\u201c${title}${/[.?!]$/.test(title) ? "" : "."}\u201d`));

  if (meta.sourceType === "journal") {
    const volume = str(meta.volume);
    const issue = str(meta.issue);
    const pages = str(meta.pages);
    const out = [];
    if (container) {
      out.push(ital(container));
      if (volume) out.push(plain(` ${volume}`));
      if (issue) out.push(plain(`${volume ? "," : ""} no. ${issue}`));
    }
    if (d.year) out.push(plain(` (${d.year})`));
    if (pages) out.push(plain(`${container || d.year ? ":" : ""} ${chicagoRange(pages)}`));
    if (hasText(out)) parts.push(plain(" "), ...endWithPeriod(out));
    if (where) parts.push(plain(` ${where}`), plain("."));
  } else if (meta.sourceType === "news") {
    // *Newspaper*, Month D, YYYY. URL.
    const out = [];
    if (container) out.push(ital(container));
    if (publisher && publisher.toLowerCase() !== container.toLowerCase()) out.push(plain(container ? `, ${publisher}` : publisher));
    if (date) out.push(plain(`${out.length ? ", " : ""}${date}`));
    if (hasText(out)) parts.push(plain(" "), ...endWithPeriod(out));
    const access = cleanDate(meta.accessDate);
    if (!d.year && access.year) parts.push(plain(` Accessed ${chicagoDate(access)}.`));
    if (where) parts.push(plain(` ${where}`), plain("."));
  } else {
    // Site Name. Publisher, Date. Accessed Date. URL.
    if (container) parts.push(plain(" "), ...endWithPeriod([plain(container)]));
    const pubLine = [];
    if (publisher && publisher.toLowerCase() !== container.toLowerCase()) pubLine.push(publisher);
    if (date) pubLine.push(date);
    if (pubLine.length) parts.push(plain(" "), ...endWithPeriod([plain(pubLine.join(", "))]));
    const access = cleanDate(meta.accessDate);
    if (!d.year && access.year) parts.push(plain(` Accessed ${chicagoDate(access)}.`));
    if (where) parts.push(plain(` ${where}`), plain("."));
  }
  return finish(parts);
}

// A Chicago short footnote: Smith, "Short Title," 45.
function chicagoInText(meta, { page } = {}) {
  const authors = readAuthors(meta);
  const loc = readLocator(page);
  const t = innerQuoted(shortTitle(titleOf(meta), 4));

  let who = "";
  if (authors.length === 1) who = lastNameOf(authors[0]);
  else if (authors.length === 2) who = `${lastNameOf(authors[0])} and ${lastNameOf(authors[1])}`;
  else if (authors.length >= 3) who = `${lastNameOf(authors[0])} et al.`;

  const pageText = loc ? (loc.kind === "range" ? chicagoRange(`${loc.start}-${loc.end}`) : loc.value) : "";
  const head = who ? `${who}, ` : "";
  const body = pageText ? `\u201c${t},\u201d ${pageText}.` : `\u201c${t}.\u201d`;
  return finish([plain(head + body)]);
}

///////////////////////////////////////////////////////////////////////////
// Harvard (Cite Them Right)
///////////////////////////////////////////////////////////////////////////

function harvardAuthors(authors) {
  if (!authors.length) return "";
  const names = authors.map(harvardName);
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]} et al.`;
}

function harvardReference(meta) {
  const authors = readAuthors(meta);
  const d = pubDate(meta);
  const title = titleOf(meta);
  const container = str(meta.containerTitle);
  const year = d.year ? String(d.year) : "n.d.";
  const where = meta.sourceType === "journal" ? locator(meta) : str(meta.url);
  const isDoi = meta.sourceType === "journal" && !!str(meta.doi);

  const authorText = harvardAuthors(authors);
  const parts = [];

  if (meta.sourceType === "web") {
    // Author (Year) *Title*. Available at: URL (Accessed: date).
    const lead = authorText || container || "";
    if (lead) parts.push(plain(lead), plain(" "));
    parts.push(plain(`(${year}) `), ...endWithPeriod([ital(title)]));
  } else {
    const lead = authorText || (meta.sourceType === "news" ? container : "");
    if (lead) parts.push(plain(lead), plain(" "));
    parts.push(plain(`(${year}) `));
    parts.push(plain(`\u2018${innerSingle(title)}\u2019`));

    if (meta.sourceType === "news") {
      const dm = d.month ? `${d.day ? d.day + " " : ""}${MONTHS[d.month - 1]}` : "";
      const tail = [];
      if (container && authorText) tail.push([ital(container)]);
      if (dm) tail.push([plain(dm)]);
      if (tail.length) parts.push(plain(", "), ...joinParts(tail, ", "));
      parts.push(plain("."));
    } else {
      const volume = str(meta.volume);
      const issue = str(meta.issue);
      const pages = str(meta.pages);
      const bits = [];
      if (container) bits.push([ital(container)]);
      const vol = volume ? `${volume}${issue ? `(${issue})` : ""}` : "";
      if (vol) bits.push([plain(vol)]);
      if (pages) bits.push([plain(`${splitRange(pages) ? "pp." : "p."} ${fullRange(pages)}`)]);
      if (bits.length) parts.push(plain(", "), ...joinParts(bits, ", "));
      parts.push(plain("."));
    }
  }

  if (where) {
    parts.push(plain(` Available at: ${where}`));
    const access = cleanDate(meta.accessDate);
    if (!isDoi && access.year) parts.push(plain(` (Accessed: ${dmyDate(access)}).`));
  }
  return finish(parts);
}

// A title inside single quotes: inner double quotes become double curly.
function innerSingle(title) {
  return str(title).replace(/["\u201c]([^"\u201d]*)["\u201d]/g, "\u201c$1\u201d").replace(/'/g, "\u2019");
}

function harvardInText(meta, { page } = {}) {
  const authors = readAuthors(meta);
  const d = pubDate(meta);
  const year = d.year ? String(d.year) : "n.d.";
  const loc = readLocator(page);

  let who = [];
  if (authors.length === 0) {
    if (meta.sourceType === "news" && str(meta.containerTitle)) who = [ital(str(meta.containerTitle))];
    else if (meta.sourceType === "web") who = [ital(shortForParenthetical(titleOf(meta)))];
    else who = [plain(`\u2018${innerSingle(shortForParenthetical(titleOf(meta)))}\u2019`)];
  } else if (authors.length === 1) who = [plain(lastNameOf(authors[0]))];
  else if (authors.length === 2) who = [plain(`${lastNameOf(authors[0])} and ${lastNameOf(authors[1])}`)];
  else if (authors.length === 3) who = [plain(`${lastNameOf(authors[0])}, ${lastNameOf(authors[1])} and ${lastNameOf(authors[2])}`)];
  else who = [plain(`${lastNameOf(authors[0])} et al.`)];

  const sep = HARVARD_INTEXT_COMMA ? ", " : " ";
  return finish([plain("("), ...who, plain(`${sep}${year}${loc ? `, ${pLabel(loc)}` : ""})`)]);
}

///////////////////////////////////////////////////////////////////////////
// Public functions
///////////////////////////////////////////////////////////////////////////

const REFERENCE = { mla: mlaReference, apa: apaReference, chicago: chicagoReference, harvard: harvardReference };
const IN_TEXT = { mla: mlaInText, apa: apaInText, chicago: chicagoInText, harvard: harvardInText };

///////////////////////////////////////////////////////////////////////////
//  Function: formatReference
//  Inputs: meta, styleId
//  Outputs: { parts, text, html } the full entry for the reference list
///////////////////////////////////////////////////////////////////////////
function formatReference(meta, styleId) {
  const fn = REFERENCE[styleId];
  if (!fn) throw new Error(`Unknown citation style: ${styleId}`);
  return fn(meta || {});
}

///////////////////////////////////////////////////////////////////////////
//  Function: formatInText
//  Inputs: meta, styleId, options ({ page })
//  Outputs: { parts, text, html, kind, label }
//    kind "parenthetical" for MLA, APA, and Harvard; "footnote" for Chicago,
//    which has no parenthetical citations in notes-bibliography style, so
//    the short footnote is given instead and labeled as such.
///////////////////////////////////////////////////////////////////////////
function formatInText(meta, styleId, options = {}) {
  const fn = IN_TEXT[styleId];
  if (!fn) throw new Error(`Unknown citation style: ${styleId}`);
  const out = fn(meta || {}, options);
  return styleId === "chicago"
    ? { ...out, kind: "footnote", label: "Short footnote (Chicago uses footnotes, not parenthetical citations)" }
    : { ...out, kind: "parenthetical", label: "Parenthetical citation" };
}

///////////////////////////////////////////////////////////////////////////
//  Function: styleNotes
//  Inputs: meta, styleId
//  Outputs: [string] short reminders about things code can't fix, such as
//    title capitalization
///////////////////////////////////////////////////////////////////////////
function styleNotes(meta, styleId) {
  const notes = [];
  const title = str(meta && meta.title);
  const letters = title.replace(/[^A-Za-z]/g, "");
  if (letters.length > 3 && (letters === letters.toUpperCase() || letters === letters.toLowerCase())) {
    notes.push("The title is all capitals or all lowercase. Check its capitalization.");
  }
  if (styleId === "apa") notes.push("APA uses sentence case for titles: capitalize only the first word, the first word after a colon, and proper nouns.");
  if (styleId === "mla" || styleId === "chicago") notes.push("This style uses title case for titles: capitalize the main words.");
  if (styleId === "harvard") notes.push("Harvard rules vary by school. This follows Cite Them Right; check your instructor\u2019s guide.");
  return notes;
}

export {
  STYLES,
  SOURCE_TYPES,
  MONTHS,
  formatReference,
  formatInText,
  styleNotes,
  shortTitle,
  initials,
  mlaRange,
  chicagoRange
};