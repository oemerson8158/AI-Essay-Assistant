///////////////////////////////////////////////////////////////////////////
// formatApply.js
//  Applies a style to the essay (Architecture 7.8, Build Plan 9.4). It takes
//  the essay's HTML, the chosen style, and the Document details, and returns
//  new HTML plus a plain-English summary of what changed. It never touches
//  the page: the caller saves the result and puts it in the editor.
//
//  What it does, in order:
//    1. prepareFormat    reads the paragraphs, drops lines at the top that
//                        only repeat the Document details, and detects roles
//                        (formatRoles.js), listing what is still ambiguous
//    2. (the caller asks /format/analyze about the ambiguous lines, or not)
//    3. finishFormat     gives every paragraph its role as data-role, sets
//                        each paragraph's tag to match (h1 to h3 and
//                        blockquote; everything else is a p), renames the
//                        reference-list heading to the style's own, removes
//                        empty paragraphs, and inserts the generated header
//                        block or title page (data-generated)
//
//  The generated blocks are marked data-generated, so formatting again
//  replaces them instead of adding a second copy. The look of every role
//  comes from CSS keyed by data-role (editor.css); the numbers come from
//  formatRules.js.
//
//  The student's words are never changed, with three disclosed exceptions:
//  the reference-list heading takes the style's name (Works Cited,
//  References, Bibliography, Reference list), empty paragraphs go, and a line
//  at the top that exactly repeats a Document details entry goes (the
//  generated header shows it). finishFormat checks that all other text came
//  through unchanged, and refuses to return anything if it didn't.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { getRules, fieldsFor, formatDetailDate, DETAIL_FIELDS } from "./formatRules.js";
import { readBlocks, detectRoles, resolveRoles, refsAreAlphabetical, collapse } from "./formatRoles.js";

const MAX_AI_ITEMS_PER_REQUEST = 40;
const EXCERPT_CHARS = 120;
const NEXT_CHARS = 60;
const HEADER_SCAN_BLOCKS = 8;          // how far down to look for lines that repeat the details
const HEADER_MAX_WORDS = 25;           // a longer paragraph means the header area is over

// The element each role is written as. Everything else is a p.
const TAG_FOR_ROLE = { h1: "h1", h2: "h2", h3: "h3", blockquote: "blockquote" };

///////////////////////////////////////////////////////////////////////////
//  Function: escapeHtml
//  Inputs: text
//  Outputs: The text safe to put inside an HTML element
///////////////////////////////////////////////////////////////////////////
function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

///////////////////////////////////////////////////////////////////////////
//  Function: hasFormatting
//  Inputs: html (the essay's saved HTML)
//  Outputs: true if any paragraph carries a role or is generated. The editor
//    is "formatted" exactly when this is true, so there is no separate flag
//    to fall out of step with the text.
///////////////////////////////////////////////////////////////////////////
function hasFormatting(html) {
  return typeof html === "string" && /\sdata-(role|generated)=/.test(html);
}

///////////////////////////////////////////////////////////////////////////
//  Function: plural
//  Inputs: n, one, many
//  Outputs: "1 paragraph" or "3 paragraphs"
///////////////////////////////////////////////////////////////////////////
function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

const sameText = (a, b) => collapse(a).toLowerCase() === collapse(b).toLowerCase();

///////////////////////////////////////////////////////////////////////////
//  Function: detailValues
//  Inputs: details, styleId
//  Outputs: The text of each details field as the style writes it (the date
//    as "3 March 2027" or "March 3, 2027"), with empty fields left out
///////////////////////////////////////////////////////////////////////////
function detailValues(details, styleId) {
  const values = {};
  Object.keys(DETAIL_FIELDS).forEach(id => {
    const raw = details && typeof details[id] === "string" ? details[id].trim() : "";
    if (!raw) return;
    values[id] = id === "date" ? formatDetailDate(raw, styleId) : raw;
  });
  return values;
}

///////////////////////////////////////////////////////////////////////////
//  Function: repeatedHeaderLines
//  Inputs: blocks, details (the raw details, with the date as stored)
//  Outputs: A Set of block indexes: lines near the top whose whole text is
//    one of the details (name, instructor, course, school, or the date in
//    any of the styles' formats). The generated header or title page shows
//    these, so a typed copy would appear twice.
///////////////////////////////////////////////////////////////////////////
function repeatedHeaderLines(blocks, details) {
  const wanted = [];
  ["studentName", "instructor", "course", "institution"].forEach(id => {
    if (typeof details[id] === "string" && details[id].trim()) wanted.push(details[id].trim());
  });
  if (typeof details.date === "string" && details.date.trim()) {
    wanted.push(details.date);
    ["mla", "apa"].forEach(styleId => wanted.push(formatDetailDate(details.date, styleId)));
  }
  if (!wanted.length) return new Set();

  const dropped = new Set();
  const content = blocks.filter(b => !b.generated && !b.empty);

  for (let k = 0; k < content.length && k < HEADER_SCAN_BLOCKS; k++) {
    const block = content[k];
    if (block.words > HEADER_MAX_WORDS) break;
    if (wanted.some(value => sameText(value, block.text))) dropped.add(block.index);
  }
  return dropped;
}

///////////////////////////////////////////////////////////////////////////
//  Function: prepareFormat
//  Inputs: { html, styleId, details, redetect }
//    redetect — ignore roles from an earlier Format and check every
//    paragraph again
//  Outputs: A "prepared" object for finishFormat, with:
//    blocks      the paragraphs (the lines dropped as repeats are marked
//                generated, so every later step skips them)
//    detected    roles code could decide, and the candidates for the AI
//    dropped     how many lines were dropped as repeats of the details
//    emptyCount  how many empty paragraphs there are to remove
///////////////////////////////////////////////////////////////////////////
function prepareFormat({ html, styleId, details, redetect = false }) {
  const values = detailValues(details, styleId);
  const read = readBlocks(html);

  const droppedSet = repeatedHeaderLines(read, details && typeof details === "object" ? details : {});
  const blocks = read.map(b => (droppedSet.has(b.index) ? { ...b, generated: true, dropped: true } : b));
  const emptyCount = blocks.filter(b => b.empty && !b.generated).length;

  return {
    styleId,
    details: values,
    rawDetails: details,
    blocks,
    detected: detectRoles(blocks, { styleId, keepExisting: !redetect }),
    dropped: droppedSet.size,
    emptyCount
  };
}

///////////////////////////////////////////////////////////////////////////
//  Function: excerpt
//  Inputs: text, max
//  Outputs: The text cut to max characters, with an ellipsis if it was cut
///////////////////////////////////////////////////////////////////////////
function excerpt(text, max) {
  const t = collapse(text);
  return t.length > max ? `${t.slice(0, max - 1).trim()}\u2026` : t;
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildAiItems
//  Inputs: prepared (from prepareFormat)
//  Outputs: [{ n, text, words, top, bold, caps, next }] one per ambiguous
//    line, for /format/analyze. Only a short excerpt of the line and the
//    start of the paragraph after it are sent, never the essay.
///////////////////////////////////////////////////////////////////////////
function buildAiItems(prepared) {
  const content = prepared.blocks.filter(b => !b.generated && !b.empty);

  return prepared.detected.candidates.map(cand => {
    const block = prepared.blocks[cand.i];
    const at = content.findIndex(b => b.index === cand.i);
    const next = at !== -1 && content[at + 1] ? content[at + 1].text : "";
    const letters = block.text.replace(/[^\p{L}]/gu, "");

    return {
      n: cand.i,
      text: excerpt(block.text, EXCERPT_CHARS),
      words: block.words,
      top: cand.top,
      bold: block.bold,
      caps: letters.length >= 3 && letters === letters.toUpperCase(),
      next: excerpt(next, NEXT_CHARS)
    };
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: chunkAiItems
//  Inputs: items (from buildAiItems), size (default 40)
//  Outputs: The items in groups no bigger than one request can carry
///////////////////////////////////////////////////////////////////////////
function chunkAiItems(items, size = MAX_AI_ITEMS_PER_REQUEST) {
  const groups = [];
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
  return groups;
}

///////////////////////////////////////////////////////////////////////////
//  Function: generatedBlock
//  Inputs: role, text
//  Outputs: The HTML of one generated paragraph
///////////////////////////////////////////////////////////////////////////
function generatedBlock(role, text) {
  return `<p data-role="${role}" data-generated="true">${escapeHtml(text)}</p>`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildFront
//  Inputs: rules, values (detailValues), studentTitle (text of the
//    student's own title paragraph, or ""), hasStudentTitle
//  Outputs: { html: [string], missing: [labels], what } the generated header
//    block or title page (and, where the style repeats the title on the first
//    page of text, a generated title), and the labels of the details still
//    empty. what is "header", "title page", or "" if nothing was added.
///////////////////////////////////////////////////////////////////////////
function buildFront(rules, values, studentTitle, hasStudentTitle) {
  const front = rules.front;
  const labels = Object.fromEntries(fieldsFor(rules.id).map(f => [f.id, f.label]));
  const html = [];
  const missing = [];

  const lineIds = front.lines.filter(id => rules.detailFields.includes(id));
  const optional = new Set(rules.id === "chicago" ? ["instructor"] : []);

  if (front.kind === "header") {
    lineIds.forEach(id => {
      if (values[id]) html.push(generatedBlock("hdrline", values[id]));
      else if (!optional.has(id)) missing.push(labels[id]);
    });
    if (front.titleInText && !hasStudentTitle) {
      if (values.title) html.push(generatedBlock("title", values.title));
      else missing.push(labels.title);
    }
    return { html, missing, what: lineIds.some(id => values[id]) ? "header" : "" };
  }

  // A title page: the title, then the details, on a page of their own.
  const title = values.title || studentTitle;
  const lines = lineIds.filter(id => values[id]);
  lineIds.forEach(id => { if (!values[id] && !optional.has(id)) missing.push(labels[id]); });
  if (!title) missing.unshift(labels.title);

  if (title || lines.length) {
    if (title) html.push(generatedBlock(lines.length ? "tptitle" : "tptitleend", title));
    lines.forEach((id, k) => html.push(generatedBlock(k === lines.length - 1 ? "tpend" : "tpline", values[id])));
  }

  if (front.titleInText && !hasStudentTitle && values.title) html.push(generatedBlock("title", values.title));

  return { html, missing, what: html.length ? "title page" : "" };
}

///////////////////////////////////////////////////////////////////////////
//  Function: finishFormat
//  Inputs: prepared (from prepareFormat), resolved (from resolveRoles)
//  Outputs: { ok: true, html, summary } or { ok: false, reason }
//    summary is { styleId, lines: [string], notes: [{ kind, text }], counts }
//      lines  what was changed, in plain English
//      notes  things to know: kind "warn" (something is missing or looks
//             wrong) or "info"
//  Summary: Builds the formatted HTML and then reads it back to check that
//    every one of the student's paragraphs is still there with the same text
//    (apart from the reference-list heading's new name). If not, ok is false
//    and nothing should be saved.
///////////////////////////////////////////////////////////////////////////
function finishFormat(prepared, resolved) {
  const rules = getRules(prepared.styleId);
  const { blocks, details: values } = prepared;
  const roles = resolved.roles.slice();
  const keep = blocks.filter(b => !b.generated && !b.empty);

  // The student's own paragraph that equals the title in the details is the title.
  if (values.title && !roles.includes("title")) {
    const near = keep.slice(0, 3).find(b => sameText(b.text, values.title));
    if (near) roles[near.index] = "title";
  }

  const titleBlock = keep.find(b => roles[b.index] === "title");
  const front = buildFront(rules, values, titleBlock ? titleBlock.text : "", !!titleBlock);

  // ---- The essay's own paragraphs ----
  const body = [];
  const expected = [];
  const counts = { title: 0, h1: 0, h2: 0, h3: 0, body: 0, blockquote: 0, refsTitle: 0, refEntry: 0 };
  let renamedRefs = false;
  let quoteMarks = 0;

  keep.forEach(block => {
    const role = roles[block.index] || "body";
    counts[role] = (counts[role] || 0) + 1;
    const tag = TAG_FOR_ROLE[role] || "p";

    let inner = block.inner;
    let text = block.text;
    if (role === "refsTitle") {
      inner = escapeHtml(rules.refs.heading);
      text = rules.refs.heading;
      if (!sameText(block.text, rules.refs.heading)) renamedRefs = true;
    }
    if (role === "blockquote" && /^["\u201c]/.test(block.text)) quoteMarks++;

    expected.push(collapse(text));
    body.push(`<${tag} data-role="${role}">${inner}</${tag}>`);
  });

  const html = front.html.join("") + body.join("");

  // ---- Check nothing of the student's was lost ----
  const back = readBlocks(html).filter(b => !b.generated && !b.empty).map(b => collapse(b.text));
  const intact = back.length === expected.length && back.every((t, i) => t === expected[i]);
  if (!intact) return { ok: false, reason: "text-mismatch" };

  // ---- The summary ----
  const lines = [`Applied ${rules.name}.`];
  const parts = [];
  if (counts.title) parts.push(plural(counts.title, "title"));
  const headings = counts.h1 + counts.h2 + counts.h3;
  if (headings) parts.push(plural(headings, "heading"));
  if (counts.blockquote) parts.push(plural(counts.blockquote, "block quote"));
  if (counts.body) parts.push(`${plural(counts.body, "paragraph")} of body text`);
  if (parts.length) lines.push(`Found ${parts.join(", ")}.`);
  if (counts.refsTitle) lines.push(`Reference list: the heading and ${plural(counts.refEntry, "entry", "entries")}.`);
  if (front.what === "header") lines.push("Added a header with your details at the top.");
  if (front.what === "title page") lines.push("Added a title page.");
  if (prepared.emptyCount) lines.push(`Removed ${plural(prepared.emptyCount, "empty paragraph")}.`);
  if (prepared.dropped) lines.push(`Removed ${plural(prepared.dropped, "line")} at the top that repeated your details (the ${front.what || "header"} shows them now).`);

  const notes = [];
  if (front.missing.length) {
    const target = rules.front.kind === "header" ? "header" : "title page";
    notes.push({ kind: "warn", text: `Add ${front.missing.join(", ")} in Document details to complete the ${target}, then press Format again.` });
  }
  if (!titleBlock && !values.title && !front.missing.includes(DETAIL_FIELDS.title.label)) {
    notes.push({ kind: "warn", text: "No title was found. Type a title as the first line, or add one in Document details." });
  }
  if (resolved.unsure > 0) {
    notes.push({ kind: "info", text: `${plural(resolved.unsure, "short line")} could be headings or body text. The AI check wasn't used, so simple rules decided. Press Format again to have the AI check ${resolved.unsure === 1 ? "it" : "them"}.` });
  }
  if (renamedRefs) {
    notes.push({ kind: "info", text: `The reference list heading is now \u201C${rules.refs.heading}\u201D, as ${rules.name} calls it.` });
  }
  if (counts.refsTitle && !refsAreAlphabetical(blocks, roles)) {
    notes.push({ kind: "warn", text: "Your reference entries don't look alphabetical. All four styles list them in alphabetical order." });
  }
  if (quoteMarks) {
    notes.push({ kind: "info", text: `Block quotes are set off by indenting, without quotation marks. ${plural(quoteMarks, "block quote")} still ${quoteMarks === 1 ? "has" : "have"} them.` });
  }
  rules.notes.forEach(text => notes.push({ kind: "info", text }));

  return { ok: true, html, summary: { styleId: prepared.styleId, lines, notes, counts } };
}

///////////////////////////////////////////////////////////////////////////
//  Function: formatDocument
//  Inputs: { html, styleId, details, redetect, ai, fallback }
//    ai — roles from /format/analyze as { [blockIndex]: role }, or null
//    fallback — decide ambiguous lines by simple rules when ai has no answer
//  Outputs: Same as finishFormat
//  Summary: The whole job in one call. Without ai it never needs the
//    network, which is how switching styles restyles instantly: every
//    paragraph already has a role, so there is nothing ambiguous.
///////////////////////////////////////////////////////////////////////////
function formatDocument({ html, styleId, details, redetect = false, ai = null, fallback = true }) {
  const prepared = prepareFormat({ html, styleId, details, redetect });
  const resolved = resolveRoles(prepared.blocks, prepared.detected, ai, { fallback });
  return finishFormat(prepared, resolved);
}

export {
  escapeHtml,
  hasFormatting,
  detailValues,
  repeatedHeaderLines,
  prepareFormat,
  buildAiItems,
  chunkAiItems,
  finishFormat,
  formatDocument,
  MAX_AI_ITEMS_PER_REQUEST,
  resolveRoles
};