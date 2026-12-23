///////////////////////////////////////////////////////////////////////////
// argumentChecks.js
//  The free local checks that sit beside argument analysis (Architecture
//  7.7, Build Plan 10.3). They cost no AI budget, run instantly on the
//  essay's own text, and are labeled "Automatic check" in the panel:
//
//    1. in-text citation style versus the selected style ("these look like
//       MLA, but APA is selected")
//    2. quotations with no citation nearby
//    3. authors cited in the text but missing from the reference list, and
//       reference entries never cited in the text
//    4. a missing reference-list heading
//    5. formatting that hasn't been applied yet
//
//  The checks are deliberately conservative: each one only speaks when the
//  evidence is plain, and each finding quotes text that really is in the
//  essay. They look at citations, not at whether a source is any good, and
//  Chicago (notes-bibliography) is treated as a footnote style, which the
//  editor doesn't support yet, so the in-text checks stand down for it.
//
//  runLocalChecks(essay, { styleId, formatted }) takes the result of
//  splitEssay (argumentModel.js) and returns findings:
//    { id, source: "auto", kind ("citation" or "format"), level ("warn" or
//      "info"), title, explanation, snippet, p, questions: [], action? }
//  An id is stable for the same problem, so dismissing a check stays
//  dismissed.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { getRules } from "./formatRules.js";
import { collapse, normalizeForMatch } from "./argumentModel.js";

// A name: one to three capitalized words ("Smith", "Garcia Marquez", "World Health Organization").
const NAME = "[A-Z][A-Za-z'\u2019\\-]+(?:\\s+(?:[A-Z][A-Za-z'\u2019\\-]+|of|for|and the)){0,3}";
// One or more authors the way a citation writes them.
const AUTHORS = `${NAME}(?:,\\s*${NAME})*(?:,?\\s*(?:&|and)\\s+${NAME})?(?:\\s+et al\\.)?`;
const YEAR = "(?:1[5-9]\\d{2}|20\\d{2})[a-z]?|n\\.d\\.";
const PAGES = "(?:,\\s*(?:pp?\\.\\s*)?\\d+(?:[-\u2013]\\d+)?)?";

const PATTERNS = {
  // (Smith, 2020)  (Smith & Jones, 2020, p. 5)
  apa: new RegExp(`\\(\\s*(${AUTHORS}),\\s*(?:${YEAR})${PAGES}\\s*\\)`, "g"),
  // (Smith 2020)  (Smith and Jones 2020, p. 5): no comma before the year
  harvard: new RegExp(`\\(\\s*(${AUTHORS})\\s+(?:${YEAR})${PAGES}\\s*\\)`, "g"),
  // (Smith 12)  (Smith and Jones 12-14)
  mla: new RegExp(`\\(\\s*(${AUTHORS})\\s+\\d{1,3}(?:[-\u2013]\\d{1,3})?\\s*\\)`, "g")
};

// "(Figure 3)" and "(Chapter 2)" look like MLA citations but are not.
const NOT_AUTHORS = /^(?:figure|fig|table|chapter|section|part|appendix|page|paragraph|step|day|week|level|phase|grade|volume|vol|no|act|scene|line|lines|book|exhibit|example|question|question|item|unit|lesson)\b/i;

const NARRATIVE = new RegExp(`\\b(${NAME}?)\\s*\\(\\s*(?:${YEAR})\\s*\\)`, "g");

const STYLE_NAMES = { mla: "MLA", apa: "APA", harvard: "Harvard", chicago: "Chicago" };
const CITATION_STYLES = ["mla", "apa", "harvard"];

const MAX_QUOTE_FINDINGS = 3;
const MAX_AUTHOR_FINDINGS = 4;

///////////////////////////////////////////////////////////////////////////
//  Function: hashOf
//  Inputs: text
//  Outputs: A short stable string for the text, so a finding about the same
//    quotation keeps the same id
///////////////////////////////////////////////////////////////////////////
function hashOf(text) {
  let h = 5381;
  const s = normalizeForMatch(text);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

///////////////////////////////////////////////////////////////////////////
//  Function: findCitations
//  Inputs: essay (from splitEssay)
//  Outputs: [{ style, text, author, p }] every in-text citation in the body
//    paragraphs that fits the MLA, APA, or Harvard pattern, with the first
//    author's name (lowercased) and the paragraph number. A match whose
//    first word is "Figure", "Table", and so on is ignored.
///////////////////////////////////////////////////////////////////////////
function findCitations(essay) {
  const found = [];
  essay.body.forEach(block => {
    CITATION_STYLES.forEach(style => {
      const re = new RegExp(PATTERNS[style].source, "g");
      let m;
      while ((m = re.exec(block.text)) !== null) {
        const authors = m[1];
        if (NOT_AUTHORS.test(authors)) continue;
        found.push({ style, text: m[0], author: firstAuthorKey(authors), p: block.index, at: m.index });
      }
    });
  });

  // A citation can match two patterns ("(Smith 2020)" is Harvard; MLA takes
  // up to three digits so it can't), so keep one per spot, preferring the more specific.
  const rank = { apa: 0, harvard: 1, mla: 2 };
  found.sort((a, b) => a.p - b.p || a.at - b.at || rank[a.style] - rank[b.style]);
  const unique = [];
  found.forEach(c => {
    const last = unique[unique.length - 1];
    if (last && last.p === c.p && last.at === c.at) return;
    unique.push(c);
  });
  return unique;
}

///////////////////////////////////////////////////////////////////////////
//  Function: firstAuthorKey
//  Inputs: authors (as a citation writes them, "Smith, Jones, & Lee")
//  Outputs: The first author's name, lowercased, without accents or a
//    leading "the": "smith"
///////////////////////////////////////////////////////////////////////////
function firstAuthorKey(authors) {
  const first = String(authors || "").split(/,|&|\band\b|\bet al\b/i)[0];
  return foldName(first);
}

function foldName(text) {
  return String(text || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/^\s*the\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

///////////////////////////////////////////////////////////////////////////
//  Function: narrativeAuthors
//  Inputs: essay
//  Outputs: [{ author, text, p }] citations written into the sentence, as in
//    "Smith (2020) argues", which APA and Harvard use
///////////////////////////////////////////////////////////////////////////
function narrativeAuthors(essay) {
  const out = [];
  essay.body.forEach(block => {
    const re = new RegExp(NARRATIVE.source, "g");
    let m;
    while ((m = re.exec(block.text)) !== null) {
      if (!m[1] || NOT_AUTHORS.test(m[1])) continue;
      out.push({ author: foldName(m[1]), text: m[0].trim(), p: block.index });
    }
  });
  return out;
}

///////////////////////////////////////////////////////////////////////////
//  Function: entryKey
//  Inputs: text (a reference entry)
//  Outputs: The name its entry starts with, lowercased: everything before
//    the first comma or full stop ("Smith, John. ..." gives "smith"; "World
//    Health Organization. ..." gives "world health organization")
///////////////////////////////////////////////////////////////////////////
function entryKey(text) {
  const lead = collapse(text).split(/[,.(]/)[0];
  return foldName(lead);
}

const shortTitle = (text, words = 8) => collapse(text).split(" ").slice(0, words).join(" ");

function finding(id, fields) {
  return { id, source: "auto", level: "warn", p: -1, snippet: "", questions: [], ...fields };
}

///////////////////////////////////////////////////////////////////////////
//  Function: styleMismatch
//  Inputs: citations, styleId
//  Outputs: [finding] when in-text citations don't look like the selected
//    style: all of one other style, or a mix. (Chicago's notes-bibliography
//    has no parenthetical citations, so any here are worth a mention.)
///////////////////////////////////////////////////////////////////////////
function styleMismatch(citations, styleId) {
  if (!citations.length) return [];
  const rules = getRules(styleId);
  const counts = { mla: 0, apa: 0, harvard: 0 };
  citations.forEach(c => { counts[c.style]++; });

  if (styleId === "chicago") {
    const top = CITATION_STYLES.slice().sort((a, b) => counts[b] - counts[a])[0];
    const sample = citations.find(c => c.style === top);
    return [finding("auto:chicago-parenthetical", {
      kind: "citation",
      level: "info",
      title: "Parenthetical citations in a Chicago paper",
      explanation: `Chicago (notes-bibliography) cites sources in footnotes, not in parentheses. Your citations look like ${STYLE_NAMES[top]}. This editor can't make footnotes yet, so add them in your word processor after exporting, or choose the style your teacher asked for.`,
      snippet: sample.text,
      p: sample.p
    })];
  }

  const own = counts[styleId];
  const others = CITATION_STYLES.filter(s => s !== styleId && counts[s] > 0);
  if (!others.length) return [];

  if (own === 0) {
    const top = others.sort((a, b) => counts[b] - counts[a])[0];
    const sample = citations.find(c => c.style === top);
    return [finding(`auto:style-mismatch:${styleId}:${top}`, {
      kind: "citation",
      title: `Citations look like ${STYLE_NAMES[top]}, but ${rules.name} is selected`,
      explanation: `${counts[top] === 1 ? "The in-text citation looks" : `All ${counts[top]} in-text citations look`} like ${STYLE_NAMES[top]}, while this essay is set to ${rules.name}. Check which style your assignment asks for, and make the style setting and the citations agree.`,
      snippet: sample.text,
      p: sample.p
    })];
  }

  const biggest = others.sort((a, b) => counts[b] - counts[a])[0];
  if (counts[biggest] >= 2 && counts[biggest] / citations.length >= 0.3) {
    const sample = citations.find(c => c.style === biggest);
    return [finding(`auto:style-mixed:${styleId}:${biggest}`, {
      kind: "citation",
      title: `Citations mix ${STYLE_NAMES[styleId]} and ${STYLE_NAMES[biggest]}`,
      explanation: `${counts[styleId]} citation${counts[styleId] === 1 ? "" : "s"} look like ${rules.name}, but ${counts[biggest]} look like ${STYLE_NAMES[biggest]}. One essay should use one style throughout.`,
      snippet: sample.text,
      p: sample.p
    })];
  }
  return [];
}

///////////////////////////////////////////////////////////////////////////
//  Function: quotesWithoutCitation
//  Inputs: essay, styleId
//  Outputs: [finding] for quotations of six or more words with no citation
//    just after them (or, for a block quote, anywhere in the block), up to
//    three, with the count of any others in the last explanation. Skipped
//    for Chicago, whose citations are footnotes.
///////////////////////////////////////////////////////////////////////////
function quotesWithoutCitation(essay, styleId) {
  if (styleId === "chicago") return [];
  const out = [];
  const seen = new Set();
  let extra = 0;

  const citedAfter = /^[\s,.;:!?)\u201d"'\u2019]*\(\s*[^()]{1,80}\)/;
  const narrativeBefore = new RegExp(`${NAME}\\s*\\(\\s*(?:${YEAR})\\s*\\)[^.]{0,80}$`);

  essay.body.forEach(block => {
    const isBlockQuote = block.role === "blockquote" || block.el.localName === "blockquote";
    const quotes = [];

    if (isBlockQuote) {
      if (block.text.split(" ").length >= 6) quotes.push({ text: block.text, end: block.text.length, isBlock: true });
    } else {
      const re = /\u201c([^\u201d]{20,}?)\u201d|"([^"]{20,}?)"/g;
      let m;
      while ((m = re.exec(block.text)) !== null) {
        const text = m[1] || m[2];
        if (text.split(" ").length >= 6) quotes.push({ text, end: m.index + m[0].length, start: m.index, isBlock: false });
      }
    }

    quotes.forEach(q => {
      let cited;
      if (q.isBlock) cited = /\([^()]*(?:\d|n\.d\.)[^()]*\)/.test(block.text);
      else cited = citedAfter.test(block.text.slice(q.end, q.end + 120)) || narrativeBefore.test(block.text.slice(Math.max(0, q.start - 140), q.start));
      if (cited) return;

      const snippet = shortTitle(q.text, 10);
      const key = hashOf(snippet);
      if (seen.has(key)) return;
      seen.add(key);

      if (out.length >= MAX_QUOTE_FINDINGS) { extra++; return; }
      out.push(finding(`auto:quote:${key}`, {
        kind: "citation",
        title: "A quotation with no citation",
        explanation: "This quotation has no citation right after it. Every quotation needs one so readers can find its source.",
        snippet,
        p: block.index
      }));
    });
  });

  if (extra && out.length) out[out.length - 1].explanation += ` ${extra} more quotation${extra === 1 ? "" : "s"} in your essay ${extra === 1 ? "also lacks" : "also lack"} a citation.`;
  return out;
}

///////////////////////////////////////////////////////////////////////////
//  Function: referenceChecks
//  Inputs: essay, citations, styleId
//  Outputs: [finding] for authors cited in the text that no reference entry
//    starts with, reference entries whose author is never mentioned, and a
//    reference list with no in-text citations at all. Needs a reference
//    list; skipped for Chicago. Abbreviations such as "WHO" are not judged.
///////////////////////////////////////////////////////////////////////////
function referenceChecks(essay, citations, styleId) {
  if (styleId === "chicago" || !essay.refs.length) return [];
  const out = [];

  const keys = essay.refs.map(r => ({ key: entryKey(r.text), text: r.text }));
  const cited = [...citations.map(c => ({ author: c.author, text: c.text, p: c.p })), ...narrativeAuthors(essay)];

  if (!cited.length) {
    return [finding("auto:no-intext", {
      kind: "citation",
      title: "A reference list but no in-text citations",
      explanation: `Your list has ${essay.refs.length} entr${essay.refs.length === 1 ? "y" : "ies"}, but no in-text citations were found. Each source in the list should be cited where you use it.`,
      snippet: shortTitle(essay.refs[0].text, 10)
    })];
  }

  // Cited in the text, missing from the list.
  const missing = new Map();
  cited.forEach(c => {
    if (!c.author || c.author.length < 2) return;
    if (/^[a-z]{2,6}$/.test(c.author) && c.text === c.text.toUpperCase()) return;
    if (c.author === c.author.toUpperCase() && /^[A-Z]{2,6}$/.test(c.text.replace(/[^A-Za-z]/g, ""))) return;
    const inList = keys.some(k => k.key === c.author || k.key.startsWith(`${c.author} `) || c.author.startsWith(`${k.key} `));
    if (!inList && !missing.has(c.author)) missing.set(c.author, c);
  });
  let n = 0;
  missing.forEach((c, author) => {
    if (n++ >= MAX_AUTHOR_FINDINGS) return;
    out.push(finding(`auto:author-missing:${author}`, {
      kind: "citation",
      title: `${capitalize(author)} is cited but not in the reference list`,
      explanation: `You cite ${capitalize(author)} in the text, but no entry in your reference list begins with that name. Add the source to the list, or check the spelling.`,
      snippet: c.text,
      p: c.p
    }));
  });

  // In the list, never cited in the text.
  const bodyText = normalizeForMatch(essay.body.map(b => b.text).join(" "));
  n = 0;
  keys.forEach(k => {
    if (!k.key || k.key.length < 2) return;
    const word = new RegExp(`(?:^|[^a-z0-9])${k.key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:[^a-z0-9]|$)`);
    if (word.test(foldName(bodyText))) return;
    if (n++ >= MAX_AUTHOR_FINDINGS) return;
    out.push(finding(`auto:ref-uncited:${k.key}`, {
      kind: "citation",
      title: `${capitalize(k.key)} is listed but never cited`,
      explanation: `A reference entry begins with ${capitalize(k.key)}, but that name doesn't appear in your essay. Cite the source where you use it, or take it out of the list.`,
      snippet: shortTitle(k.text, 10)
    }));
  });

  return out;
}

function capitalize(text) {
  return String(text).replace(/\b[a-z]/g, c => c.toUpperCase());
}

///////////////////////////////////////////////////////////////////////////
//  Function: looksLikeReferences
//  Inputs: essay
//  Outputs: true if the last two or more paragraphs each look like a
//    reference entry: a name and comma near the start and a four-digit year.
//    Used to notice a reference list that has no heading.
///////////////////////////////////////////////////////////////////////////
function looksLikeReferences(essay) {
  const tail = essay.body.slice(-3);
  const entries = tail.filter(b => /^[A-Z][A-Za-z'\u2019\- ]{1,40},\s+[A-Z]/.test(b.text) && /\b(1[5-9]\d{2}|20\d{2})\b/.test(b.text));
  return entries.length >= 2;
}

///////////////////////////////////////////////////////////////////////////
//  Function: headingChecks
//  Inputs: essay, citations, styleId, formatted
//  Outputs: [finding] when the essay cites sources (or ends in what looks
//    like a reference list) but has no reference-list heading, and, for an
//    essay not yet formatted, when the heading isn't the one the style uses
///////////////////////////////////////////////////////////////////////////
function headingChecks(essay, citations, styleId, formatted) {
  const rules = getRules(styleId);
  const name = rules.refs.heading;

  if (!essay.refsHeading) {
    if (!citations.length && !looksLikeReferences(essay)) return [];
    const tail = essay.body[essay.body.length - 1];
    return [finding("auto:no-refs-heading", {
      kind: "citation",
      title: `No ${name} heading`,
      explanation: `This essay cites sources, but I couldn't find a reference list heading. In ${rules.name}, the list of sources goes on its own page under the heading \u201C${name}\u201D.`,
      snippet: citations.length ? citations[0].text : "",
      p: citations.length ? citations[0].p : (tail ? tail.index : -1)
    })];
  }

  const written = collapse(essay.refsHeading.text).replace(/[:.]+$/, "");
  if (!formatted && written.toLowerCase() !== name.toLowerCase()) {
    return [finding("auto:refs-heading-name", {
      kind: "citation",
      level: "info",
      title: `${rules.name} calls it \u201C${name}\u201D`,
      explanation: `Your list is headed \u201C${written}\u201D. ${rules.name} uses \u201C${name}\u201D. The Format tab renames it for you.`,
      snippet: essay.refsHeading.text
    })];
  }
  return [];
}

///////////////////////////////////////////////////////////////////////////
//  Function: runLocalChecks
//  Inputs: essay (from splitEssay), { styleId, formatted }
//  Outputs: [finding] every automatic finding, most useful first. An essay
//    with no words gives none.
///////////////////////////////////////////////////////////////////////////
function runLocalChecks(essay, { styleId = "mla", formatted = false } = {}) {
  if (!essay.body.length) return [];

  const citations = findCitations(essay);
  const rules = getRules(styleId);
  const out = [];

  if (!formatted) {
    out.push(finding("auto:not-formatted", {
      kind: "format",
      level: "info",
      title: "Formatting hasn't been applied",
      explanation: `The Format tab can set this essay up in ${rules.name} for you: fonts, spacing, indents, a ${rules.front.kind === "header" ? "header" : "title page"}, and the reference list.`,
      action: "format"
    }));
  }

  out.push(...styleMismatch(citations, styleId));
  out.push(...headingChecks(essay, citations, styleId, formatted));
  out.push(...referenceChecks(essay, citations, styleId));
  out.push(...quotesWithoutCitation(essay, styleId));

  const order = { warn: 0, info: 1 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}

export {
  findCitations,
  narrativeAuthors,
  entryKey,
  runLocalChecks
};