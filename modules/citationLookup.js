///////////////////////////////////////////////////////////////////////////
// citationLookup.js
//  The browser's side of looking up a citation (Architecture 7.10, Build
//  Plan 8.4, 8.5): clean the link, ask the worker, check what comes back,
//  remember it for the session, and work out which "heads up" chips to show.
//
//  Nothing from the worker is trusted. normalizeLookup() rebuilds the
//  metadata field by field with type and length checks, so a damaged or
//  odd answer can only produce an odd-looking citation, never break the
//  page.
//
//  A lookup result is an "entry":
//    { key, meta, status, notes, blocked, message, edited (Set) }
//  meta is what citationFormatters.js reads; status says where each field
//  came from ("found", "ai", "derived", "missing"); edited holds the names
//  of fields the student changed by hand (which then count as theirs).
//  Entries are cached per link for the session and are shared by the
//  citation generator and the parenthetical card, so a correction made in
//  one shows in the other.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { lookupCitationRequest } from "./api.js";

const STYLE_KEY = "essay.citationStyle";
const STYLE_IDS = ["mla", "apa", "chicago", "harvard"];
const SOURCE_TYPE_IDS = ["web", "news", "journal"];
const MAX_AUTHORS = 20;

///////////////////////////////////////////////////////////////////////////
//  Function: todayParts
//  Inputs: None
//  Outputs: Today's date as { year, month, day } (numbers), from the
//    student's own clock
///////////////////////////////////////////////////////////////////////////
function todayParts() {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

///////////////////////////////////////////////////////////////////////////
//  Function: emptyMeta
//  Inputs: sourceType (default "web"), url
//  Outputs: A metadata object with nothing filled in except the access date
///////////////////////////////////////////////////////////////////////////
function emptyMeta(sourceType = "web", url = "") {
  return {
    sourceType,
    title: "",
    containerTitle: "",
    publisher: "",
    authors: [],
    date: { year: "", month: "", day: "" },
    accessDate: todayParts(),
    volume: "",
    issue: "",
    pages: "",
    doi: "",
    url
  };
}

const text = (value, max) => (typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");

function readDate(raw) {
  const year = raw && Number.isInteger(Number(raw.year)) && String(raw.year).length === 4 ? Number(raw.year) : "";
  if (!year) return { year: "", month: "", day: "" };
  const month = Number.isInteger(Number(raw.month)) && raw.month !== "" && raw.month >= 1 && raw.month <= 12 ? Number(raw.month) : "";
  const day = month && Number.isInteger(Number(raw.day)) && raw.day !== "" && raw.day >= 1 && raw.day <= 31 ? Number(raw.day) : "";
  return { year, month, day };
}

function readAuthors(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_AUTHORS).map(a => {
    if (!a || typeof a !== "object") return null;
    const org = text(a.org, 120);
    if (org) return { org };
    const last = text(a.last, 80);
    const first = text(a.first, 80);
    return last || first ? { first, last } : null;
  }).filter(Boolean);
}

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeMeta
//  Inputs: raw (metadata from the worker)
//  Outputs: A clean metadata object (see emptyMeta) built field by field
///////////////////////////////////////////////////////////////////////////
function normalizeMeta(raw, sourceType) {
  const r = raw && typeof raw === "object" ? raw : {};
  const url = text(r.url, 2000);
  return {
    sourceType: SOURCE_TYPE_IDS.includes(sourceType) ? sourceType : "web",
    title: text(r.title, 300),
    containerTitle: text(r.containerTitle, 150),
    publisher: text(r.publisher, 150),
    authors: readAuthors(r.authors),
    date: readDate(r.date),
    accessDate: todayParts(),
    volume: text(r.volume, 20),
    issue: text(r.issue, 20),
    pages: text(r.pages, 30),
    doi: text(r.doi, 200).replace(/^https?:\/\/(dx\.)?doi\.org\//i, ""),
    url: /^https?:\/\//i.test(url) ? url : ""
  };
}

const STATUS_VALUES = ["found", "ai", "derived", "missing"];

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeLookup
//  Inputs: data (the worker's answer), key (the cache key)
//  Outputs: An entry. A blocked answer becomes an entry with an empty form
//    and the worker's message.
///////////////////////////////////////////////////////////////////////////
function normalizeLookup(data, key) {
  const d = data && typeof data === "object" ? data : {};
  const meta = normalizeMeta(d.meta, d.sourceType);

  const status = {};
  if (d.status && typeof d.status === "object") {
    Object.entries(d.status).forEach(([field, value]) => {
      if (STATUS_VALUES.includes(value)) status[field] = value;
    });
  }

  const notes = Array.isArray(d.notes) ? d.notes.filter(n => typeof n === "string").slice(0, 10) : [];
  const blocked = d.blocked === true;

  return {
    key,
    meta,
    status,
    notes,
    blocked,
    message: blocked ? text(d.message, 300) || "That page couldn't be read. Fill in the details by hand." : "",
    edited: new Set()
  };
}

///////////////////////////////////////////////////////////////////////////
//  Function: blankEntry
//  Inputs: key, url
//  Outputs: An entry for entering a source by hand
///////////////////////////////////////////////////////////////////////////
function blankEntry(key = "", url = "") {
  return { key, meta: emptyMeta("web", url), status: {}, notes: [], blocked: false, message: "", edited: new Set() };
}

///////////////////////////////////////////////////////////////////////////
//  Function: cleanInputUrl
//  Inputs: value (what the student typed or pasted)
//  Outputs: { ok: true, value } or { ok: false, message }. A bare address
//    like "example.com/page" gets https:// added; a DOI is kept as typed.
//    The worker checks the link again; this only catches obvious slips
//    before a request is spent.
///////////////////////////////////////////////////////////////////////////
function cleanInputUrl(value) {
  const typed = String(value || "").trim();
  if (!typed) return { ok: false, message: "Paste a link to the source first." };
  if (/^(?:doi:\s*)?10\.\d{4,9}\/\S+$/i.test(typed)) return { ok: true, value: typed.replace(/^doi:\s*/i, "") };
  if (/\s/.test(typed)) return { ok: false, message: "That doesn't look like a link. Links don't have spaces in them." };

  let candidate = typed;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) candidate = `https://${candidate}`;
  try {
    const url = new URL(candidate);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname.includes(".")) throw new Error("not a web link");
  } catch {
    return { ok: false, message: "That doesn't look like a link to a web page. Check it and try again." };
  }
  return { ok: true, value: candidate };
}

// The cache key for a link: case and a trailing slash don't matter.
function keyFor(value) {
  const typed = String(value || "").trim();
  if (/^10\.\d{4,9}\//.test(typed)) return typed.toLowerCase();
  try {
    const url = new URL(typed);
    url.hash = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return typed.toLowerCase();
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: fieldLabel
//  Inputs: field, sourceType
//  Outputs: The name of a field as a student would say it
///////////////////////////////////////////////////////////////////////////
function fieldLabel(field, sourceType) {
  if (field === "containerTitle") return sourceType === "journal" ? "journal name" : sourceType === "news" ? "publication name" : "site name";
  return { authors: "author", date: "date", title: "title", publisher: "publisher", volume: "volume", issue: "issue", pages: "pages", doi: "DOI" }[field] || field;
}

const isBlank = value => {
  if (Array.isArray(value)) return value.length === 0;
  if (value && typeof value === "object") return !value.year;
  return !String(value || "").trim();
};

///////////////////////////////////////////////////////////////////////////
//  Function: chipsFor
//  Inputs: entry, styleId
//  Outputs: [{ kind: "warn" | "ai" | "info", text }] the heads-up notes to
//    show with a citation: what wasn't found, and what an AI suggested.
//    They follow the current values, so filling a blank by hand clears its
//    chip.
///////////////////////////////////////////////////////////////////////////
function chipsFor(entry, styleId) {
  const chips = [];
  const meta = entry.meta;
  const type = meta.sourceType;
  const stillAi = field => entry.status[field] === "ai" && !entry.edited.has(field) && !isBlank(meta[field]);

  if (isBlank(meta.title)) chips.push({ kind: "warn", text: "No title found." });
  if (isBlank(meta.authors)) chips.push({ kind: "warn", text: "No author found." });

  if (isBlank(meta.date.year)) {
    if (type === "journal") chips.push({ kind: "warn", text: "No year found." });
    else if (styleId === "apa" || styleId === "harvard") chips.push({ kind: "warn", text: "No date found: using n.d." });
    else chips.push({ kind: "warn", text: "No date found: the access date is used instead." });
  }

  if (entry.status.containerTitle === "derived" && !entry.edited.has("containerTitle") && !isBlank(meta.containerTitle)) {
    chips.push({ kind: "info", text: "No site name found, so the web address is used." });
  } else if (isBlank(meta.containerTitle)) {
    chips.push({ kind: "warn", text: `No ${fieldLabel("containerTitle", type)} found.` });
  }

  if (type === "journal") {
    const missing = ["volume", "issue", "pages"].filter(f => isBlank(meta[f]));
    if (missing.length) chips.push({ kind: "warn", text: `Journal details missing: ${missing.join(", ")}.` });
  }

  const aiFields = ["authors", "date", "containerTitle", "publisher"].filter(stillAi).map(f => fieldLabel(f, type));
  if (aiFields.length) chips.push({ kind: "ai", text: `AI-suggested ${aiFields.join(", ")}. Please verify ${aiFields.length === 1 ? "it" : "them"} in the source.` });

  if (entry.notes.includes("unsupported_type")) {
    chips.push({ kind: "warn", text: "This may be a different kind of source (such as a book chapter). The format here may not be right." });
  }
  if (entry.notes.includes("ai_unavailable")) {
    chips.push({ kind: "info", text: "The AI was busy, so some blanks weren't filled in." });
  }
  return chips;
}

///////////////////////////////////////////////////////////////////////////
//  Function: createCitationSession
//  Inputs: None
//  Outputs: One of these is shared by the citation cards:
//    lookup(input, hooks)   Promise of { ok: true, entry, cached } or
//                           { ok: false, message } / { ok: false, cancelled }
//    manual(url)            an entry for typing a source in by hand
//    remember(entry)        keep an entry for the session
//    getStyle(), setStyle(id), onStyleChange(fn)
//    lastLink               the link last looked up (so the second card can
//                           offer it)
//  Summary: The cache holds entries for the life of the page, keyed by link,
//    so a source is looked up once however many cards or styles use it.
///////////////////////////////////////////////////////////////////////////
function createCitationSession() {
  const cache = new Map();
  const listeners = [];
  let style = "mla";
  try {
    const saved = localStorage.getItem(STYLE_KEY);
    if (STYLE_IDS.includes(saved)) style = saved;
  } catch { /* storage unavailable: keep the default */ }

  const session = {
    lastLink: "",

    getStyle: () => style,

    setStyle(id) {
      if (!STYLE_IDS.includes(id) || id === style) return;
      style = id;
      try { localStorage.setItem(STYLE_KEY, id); } catch { /* not saved */ }
      listeners.forEach(fn => fn(style));
    },

    onStyleChange(fn) {
      listeners.push(fn);
    },

    remember(entry) {
      if (entry.key) cache.set(entry.key, entry);
    },

    manual(url = "") {
      const entry = blankEntry(url ? keyFor(url) : "", url);
      if (entry.key) cache.set(entry.key, entry);
      return entry;
    },

    peek(input) {
      const cleaned = cleanInputUrl(input);
      return cleaned.ok ? cache.get(keyFor(cleaned.value)) || null : null;
    },

    async lookup(input, hooks = {}) {
      const cleaned = cleanInputUrl(input);
      if (!cleaned.ok) return { ok: false, message: cleaned.message };

      const key = keyFor(cleaned.value);
      if (cache.has(key)) {
        session.lastLink = cleaned.value;
        return { ok: true, entry: cache.get(key), cached: true };
      }

      const result = await lookupCitationRequest({ url: cleaned.value, ...hooks });
      if (!result.ok) return result;

      const entry = normalizeLookup(result.data, key);
      if (!entry.meta.url && !entry.blocked) entry.meta.url = /^https?:/i.test(cleaned.value) ? cleaned.value : "";
      cache.set(key, entry);
      session.lastLink = cleaned.value;
      return { ok: true, entry, cached: false };
    }
  };

  return session;
}

export {
  STYLE_KEY,
  todayParts,
  emptyMeta,
  normalizeMeta,
  normalizeLookup,
  blankEntry,
  cleanInputUrl,
  keyFor,
  fieldLabel,
  chipsFor,
  createCitationSession
};