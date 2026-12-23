///////////////////////////////////////////////////////////////////////////
// argumentModel.js
//  The pure logic behind argument analysis (Architecture 7.7, Build Plan
//  10.1 to 10.5). No network and no page: everything here can be tested with
//  plain data.
//
//  What lives here:
//    splitEssay           cuts the essay into the paragraphs that are
//                         analyzed (the argument), the reference list, and
//                         everything else. The same cut is used for the AI
//                         request, for checking snippets, and for finding a
//                         passage on screen, so a paragraph number always
//                         means the same paragraph.
//    findSnippet          looks for a quoted snippet in the essay, ignoring
//                         differences in spacing, quotation marks, and dashes
//    verifyFindings       "verify before showing": a snippet that is not in
//                         the essay is removed, and a finding that can't be
//                         placed at all is dropped
//    mergeRun             folds a new run into the earlier findings. A
//                         resolved or dismissed finding can never come back,
//                         and an open one that is no longer reported is
//                         marked resolved
//    fitMapsToBudget      trims the argument maps so the critique request
//                         fits the AI's per-minute budget
//
//  A finding is { id, source ("ai" or "auto"), kind, title, explanation, p,
//  snippet, questions, status ("open", "resolved", "dismissed") }.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { normalizeWithMap, stripOuterQuotes } from "./quoteVerify.js";
import { isRefsHeading } from "./formatRoles.js";

// One analysis section, and the longest essay analyzed (Architecture 8.2, 10).
const SECTION_CHARS = 6500;
const MAX_ESSAY_CHARS = 40000;

// What one critique request can carry for the maps and for the earlier
// findings. The worker's own budget check is the last word; these keep the
// browser from sending what it would only refuse.
const MAX_MAP_CHARS = 9500;
const MAX_PREVIOUS_SENT = 15;
const PREVIOUS_SNIPPET_CHARS = 100;

const MIN_SNIPPET_CHARS = 8;

const KIND_WEIGHT = { thesis: 0, counter: 1, claim: 2, rebuttal: 3, evidence: 4, conclusion: 5 };

///////////////////////////////////////////////////////////////////////////
//  Function: collapse
//  Inputs: text
//  Outputs: The text with each run of whitespace turned into one space
///////////////////////////////////////////////////////////////////////////
function collapse(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeForMatch
//  Inputs: text
//  Outputs: The text with spacing, quotation marks, dashes, and ellipses
//    made uniform (the same normalizer the quote finder uses), for
//    comparing a snippet with the essay
///////////////////////////////////////////////////////////////////////////
function normalizeForMatch(text) {
  return normalizeWithMap(text).norm.toLowerCase();
}

///////////////////////////////////////////////////////////////////////////
//  Function: blockText
//  Inputs: el (a block element)
//  Outputs: The block's visible text, whitespace collapsed, a <br> counted
//    as a space
///////////////////////////////////////////////////////////////////////////
function blockText(el) {
  const clone = el.cloneNode(true);
  clone.querySelectorAll("br").forEach(br => br.replaceWith(" "));
  return collapse(clone.textContent);
}

///////////////////////////////////////////////////////////////////////////
//  Function: splitEssay
//  Inputs: container (an element whose children are the essay's blocks:
//    the live editor, or a detached element made from saved HTML)
//  Outputs: {
//      body        [{ index, el, text, role }] the paragraphs analyzed, in
//                  order. index is the paragraph number used everywhere.
//      refs        [{ el, text }] the reference list's entries
//      refsHeading { el, text } or null
//      all         every non-empty, non-generated block: body, then refs
//      bodyChars   the characters in body
//    }
//  Summary: Blocks the app generated (data-generated: the header block or
//    title page) and empty blocks are skipped. The reference list starts at
//    a block with data-role "refsTitle" or, failing that, at the last lone
//    line that reads "Works Cited", "References", "Bibliography" and the
//    like with text before it, and runs to the end.
///////////////////////////////////////////////////////////////////////////
function splitEssay(container) {
  const blocks = [];
  Array.from(container.children).forEach(el => {
    if (el.hasAttribute("data-generated")) return;
    const text = blockText(el);
    if (!text) return;
    blocks.push({ el, text, role: el.getAttribute("data-role") || "" });
  });

  let refsAt = -1;
  for (let k = blocks.length - 1; k >= 0; k--) {
    if (blocks[k].role === "refsTitle") { refsAt = k; break; }
  }
  if (refsAt === -1) {
    for (let k = blocks.length - 1; k >= 1; k--) {
      const b = blocks[k];
      const words = b.text.split(" ").length;
      if (isRefsHeading({ empty: false, generated: false, words, text: b.text })) { refsAt = k; break; }
    }
  }

  const bodyBlocks = refsAt === -1 ? blocks : blocks.slice(0, refsAt);
  const refBlocks = refsAt === -1 ? [] : blocks.slice(refsAt + 1);

  const body = bodyBlocks.map((b, index) => ({ index, el: b.el, text: b.text, role: b.role }));
  const refs = refBlocks.map(b => ({ el: b.el, text: b.text }));
  const refsHeading = refsAt === -1 ? null : { el: blocks[refsAt].el, text: blocks[refsAt].text };

  return {
    body,
    refs,
    refsHeading,
    all: [...body.map(b => ({ el: b.el, text: b.text, region: "body", index: b.index })), ...refs.map(r => ({ el: r.el, text: r.text, region: "refs", index: null }))],
    bodyChars: body.reduce((n, b) => n + b.text.length, 0)
  };
}

///////////////////////////////////////////////////////////////////////////
//  Function: essayFromHtml
//  Inputs: html (the essay as saved)
//  Outputs: splitEssay's result for it, built from a detached copy
///////////////////////////////////////////////////////////////////////////
function essayFromHtml(html) {
  const doc = new DOMParser().parseFromString(`<body>${typeof html === "string" ? html : ""}</body>`, "text/html");
  return splitEssay(doc.body);
}

///////////////////////////////////////////////////////////////////////////
//  Function: findSnippet
//  Inputs: essay (from splitEssay), snippet, hintIndex (the paragraph
//    number the finding names, or null)
//  Outputs: { region: "body" | "refs", index, el, text } for the block that
//    contains the snippet, or null. The hinted paragraph is tried first, then
//    the other paragraphs in order, then the reference list, so a paragraph
//    added or removed since the analysis does not lose the passage.
///////////////////////////////////////////////////////////////////////////
function findSnippet(essay, snippet, hintIndex = null) {
  const needle = normalizeForMatch(stripOuterQuotes(String(snippet || "")));
  if (needle.length < MIN_SNIPPET_CHARS) return null;

  const ordered = [];
  const hinted = Number.isInteger(hintIndex) ? essay.body[hintIndex] : null;
  if (hinted) ordered.push({ region: "body", index: hinted.index, el: hinted.el, text: hinted.text });
  essay.body.forEach(b => { if (b !== hinted) ordered.push({ region: "body", index: b.index, el: b.el, text: b.text }); });
  essay.refs.forEach(r => ordered.push({ region: "refs", index: null, el: r.el, text: r.text }));

  for (const block of ordered) {
    if (normalizeForMatch(block.text).includes(needle)) return block;
  }
  return null;
}

///////////////////////////////////////////////////////////////////////////
//  Function: newFindingId
//  Outputs: A random id for a finding
///////////////////////////////////////////////////////////////////////////
function newFindingId() {
  const rand = (typeof crypto !== "undefined" && crypto.randomUUID) ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `f-${rand}`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: verifyFindings
//  Inputs: findings (from /argument/critique), essay (from splitEssay)
//  Outputs: { findings, blanked, dropped }
//    findings  each with its paragraph number corrected to where the snippet
//              really is. A snippet that is not in the essay is blanked (the
//              finding is kept as paragraph-only when its paragraph number
//              is valid), and a finding with no usable snippet and no valid
//              paragraph is dropped. Every kept snippet is real.
///////////////////////////////////////////////////////////////////////////
function verifyFindings(findings, essay) {
  const kept = [];
  let blanked = 0;
  let dropped = 0;

  (Array.isArray(findings) ? findings : []).forEach(f => {
    let snippet = collapse(f.snippet);
    let p = Number.isInteger(f.p) ? f.p : -1;

    if (snippet) {
      const hit = findSnippet(essay, snippet, p >= 0 ? p : null);
      if (hit && hit.region === "body") {
        p = hit.index;
      } else if (hit) {
        p = -1;     // in the reference list: keep the snippet, there is no body paragraph
      } else {
        snippet = "";
        blanked++;
      }
    }

    if (!snippet && !(p >= 0 && p < essay.body.length)) { dropped++; return; }

    kept.push({
      id: newFindingId(),
      source: "ai",
      kind: f.kind,
      title: f.title,
      explanation: f.explanation,
      p,
      snippet,
      questions: Array.isArray(f.questions) ? f.questions.slice(0, 3) : [],
      status: "open"
    });
  });

  return { findings: kept, blanked, dropped };
}

///////////////////////////////////////////////////////////////////////////
//  Function: wordSet
//  Inputs: text
//  Outputs: A Set of the text's words (lowercase, letters and digits, more
//    than two characters)
///////////////////////////////////////////////////////////////////////////
function wordSet(text) {
  return new Set(String(text || "").toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").split(/\s+/).filter(w => w.length > 2));
}

///////////////////////////////////////////////////////////////////////////
//  Function: jaccard
//  Inputs: a, b (Sets)
//  Outputs: The overlap of the two sets, 0 to 1
///////////////////////////////////////////////////////////////////////////
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  a.forEach(w => { if (b.has(w)) shared++; });
  return shared / (a.size + b.size - shared);
}

///////////////////////////////////////////////////////////////////////////
//  Function: sameFinding
//  Inputs: a, b (findings)
//  Outputs: true if the two point at the same problem: the same snippet (or
//    one inside the other, or three quarters of the same words), or the same kind in the
//    same paragraph with nearly the same title, or almost the same title
//  Summary: The model words things differently each run, so matching is by
//    where a finding points first and by its title second.
///////////////////////////////////////////////////////////////////////////
function sameFinding(a, b) {
  const sa = normalizeForMatch(a.snippet);
  const sb = normalizeForMatch(b.snippet);
  if (sa.length >= MIN_SNIPPET_CHARS && sb.length >= MIN_SNIPPET_CHARS) {
    if (sa === sb || sa.includes(sb) || sb.includes(sa)) return true;
    if (jaccard(wordSet(sa), wordSet(sb)) >= 0.75) return true;
  }

  const ta = wordSet(a.title);
  const tb = wordSet(b.title);
  const titleOverlap = jaccard(ta, tb);
  if (titleOverlap >= 0.8) return true;
  if (a.kind === b.kind && a.p === b.p && a.p >= 0 && titleOverlap >= 0.5) return true;
  return false;
}

///////////////////////////////////////////////////////////////////////////
//  Function: weaklySame
//  Inputs: settled (an earlier finding), f (a new one)
//  Outputs: true if a new finding is probably a rewording of a resolved or
//    dismissed one that has nothing to compare by: same kind, same
//    paragraph, and at least one of the two has no snippet. Used only
//    against settled findings, because wrongly hiding a new problem is the
//    smaller mistake than showing the student a problem they already put
//    aside.
///////////////////////////////////////////////////////////////////////////
function weaklySame(settled, f) {
  return settled.status !== "open" &&
    settled.kind === f.kind &&
    settled.p === f.p && f.p >= 0 &&
    (!settled.snippet || !f.snippet);
}

///////////////////////////////////////////////////////////////////////////
//  Function: mergeRun
//  Inputs: previous (the earlier AI findings, with their statuses), fresh
//    (verified findings from this run), { complete }
//    complete — false for a run that was stopped or cut short, so findings
//    not reported are not assumed fixed
//  Outputs: { findings, added, stillOpen, autoResolved, suppressed }
//    findings      the merged list
//    added         new open findings
//    stillOpen     earlier open findings reported again (kept, updated)
//    autoResolved  earlier open findings not reported this time, now marked
//                  resolved (resolvedBy "rerun"), only for a complete run
//    suppressed    new findings that matched an earlier resolved or
//                  dismissed one, which stay as they are and are not shown
//                  again
///////////////////////////////////////////////////////////////////////////
function mergeRun(previous, fresh, { complete = true } = {}) {
  const merged = previous.map(f => ({ ...f }));
  const reportedAgain = new Set();
  let added = 0;
  let stillOpen = 0;
  let suppressed = 0;

  fresh.forEach(f => {
    const match = merged.find(m => sameFinding(m, f)) || merged.find(m => weaklySame(m, f));
    if (!match) {
      merged.push({ ...f });
      added++;
      return;
    }
    if (match.status !== "open") { suppressed++; return; }

    // Reported again: keep its id and status, take the newer wording and place.
    reportedAgain.add(match.id);
    Object.assign(match, {
      kind: f.kind,
      title: f.title,
      explanation: f.explanation,
      p: f.p,
      snippet: f.snippet || match.snippet,
      questions: f.questions.length ? f.questions : match.questions
    });
    stillOpen++;
  });

  let autoResolved = 0;
  if (complete) {
    merged.forEach(m => {
      if (m.source === "ai" && m.status === "open" && !reportedAgain.has(m.id) && !fresh.some(f => sameFinding(m, f))) {
        m.status = "resolved";
        m.resolvedBy = "rerun";
        autoResolved++;
      }
    });
  }

  return { findings: merged, added, stillOpen, autoResolved, suppressed };
}

///////////////////////////////////////////////////////////////////////////
//  Function: previousForRequest
//  Inputs: findings (all the earlier AI findings)
//  Outputs: [{ title, snippet, status }] for the critique request: open
//    findings first, then the newest settled ones, at most 15, snippets cut
//    short. Sent so the model does not repeat them.
///////////////////////////////////////////////////////////////////////////
function previousForRequest(findings) {
  const open = findings.filter(f => f.status === "open");
  const settled = findings.filter(f => f.status !== "open").reverse();
  return [...open, ...settled].slice(0, MAX_PREVIOUS_SENT).map(f => ({
    title: f.title,
    snippet: collapse(f.snippet).slice(0, PREVIOUS_SNIPPET_CHARS),
    status: f.status
  }));
}

///////////////////////////////////////////////////////////////////////////
//  Function: mapLength
//  Inputs: item ({ p, kind, quote, note, cited })
//  Outputs: How long the item is when written into the critique prompt
///////////////////////////////////////////////////////////////////////////
function mapLength(item) {
  return `[${item.p}] ${item.kind}${item.cited ? " (cited)" : ""}${item.quote ? `: "${item.quote}"` : ""}${item.note ? ` | ${item.note}` : ""}`.length + 1;
}

const totalLength = items => items.reduce((n, item) => n + mapLength(item), 0);

///////////////////////////////////////////////////////////////////////////
//  Function: fitMapsToBudget
//  Inputs: items (every section's map items), maxChars (default 9,500)
//  Outputs: { items, trimmed } or null if it can't be made to fit
//  Summary: Tries, in order: everything; notes dropped where there is a
//    quote; then at most two moves per paragraph; then one. The moves kept
//    are the ones that matter most (thesis, then counterarguments, then
//    claims). null means the essay is too complex for one analysis.
///////////////////////////////////////////////////////////////////////////
function fitMapsToBudget(items, maxChars = MAX_MAP_CHARS) {
  if (totalLength(items) <= maxChars) return { items, trimmed: false };

  const noNotes = items.map(i => (i.quote ? { ...i, note: "" } : i));
  if (totalLength(noNotes) <= maxChars) return { items: noNotes, trimmed: true };

  const keepTop = limit => {
    const byParagraph = new Map();
    noNotes.forEach(i => {
      if (!byParagraph.has(i.p)) byParagraph.set(i.p, []);
      byParagraph.get(i.p).push(i);
    });
    const out = [];
    byParagraph.forEach(list => {
      list.sort((a, b) => (KIND_WEIGHT[a.kind] ?? 9) - (KIND_WEIGHT[b.kind] ?? 9));
      out.push(...list.slice(0, limit));
    });
    return out.sort((a, b) => a.p - b.p);
  };

  for (const limit of [2, 1]) {
    const fewer = keepTop(limit);
    if (totalLength(fewer) <= maxChars) return { items: fewer, trimmed: true };
  }
  return null;
}

///////////////////////////////////////////////////////////////////////////
//  Function: setFindingStatus
//  Inputs: findings, id, status ("open", "resolved", or "dismissed")
//  Outputs: A new list with that finding's status changed. Restoring a
//    finding (back to open) clears how it was resolved.
///////////////////////////////////////////////////////////////////////////
function setFindingStatus(findings, id, status) {
  return findings.map(f => {
    if (f.id !== id) return f;
    const next = { ...f, status };
    if (status === "open") delete next.resolvedBy;
    return next;
  });
}

export {
  SECTION_CHARS,
  MAX_ESSAY_CHARS,
  MAX_MAP_CHARS,
  collapse,
  normalizeForMatch,
  blockText,
  splitEssay,
  essayFromHtml,
  findSnippet,
  verifyFindings,
  sameFinding,
  mergeRun,
  previousForRequest,
  fitMapsToBudget,
  setFindingStatus,
  wordSet,
  jaccard
};