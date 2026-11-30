///////////////////////////////////////////////////////////////////////////
// tabsModel.js
//  The rules of a document's tabs, outline answers, and merge, as plain
//  functions (Architecture 7.4, 7.5, 7.7). Nothing here touches the page's
//  editors or Firebase; the only browser feature used is the sanitizer's
//  DOMParser, through plainTextOf.
//
//  A tab is { id, sectionId, title, order, html }. sectionId is a template
//  section's id, or "draft" for the Draft tab. Tab ids are "tab-<sectionId>".
//  Outline answers are { [sectionId]: { [fieldId]: text } }.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { sanitizeHtml, plainTextOf } from "./sanitize.js";

const DRAFT_ID = "draft";
const MAX_ANSWER_CHARS = 5000;
const MAX_TAB_TITLE = 120;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
const STAGES = ["drafting", "tabs", "revision"];

function tabIdFor(sectionId) {
  return `tab-${sectionId}`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: isBlankHtml
//  Inputs: html
//  Outputs: true if the HTML holds no text
///////////////////////////////////////////////////////////////////////////
function isBlankHtml(html) {
  return typeof html !== "string" || plainTextOf(html).trim() === "";
}

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeStage
//  Inputs: value
//  Outputs: "drafting", "tabs", or "revision" (anything else: "drafting")
///////////////////////////////////////////////////////////////////////////
function normalizeStage(value) {
  return STAGES.includes(value) ? value : "drafting";
}

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeAnswers
//  Inputs: raw (a stored outlineAnswers value)
//  Outputs: { [sectionId]: { [fieldId]: string } } with only well-formed
//    entries, each answer capped at 5,000 characters
///////////////////////////////////////////////////////////////////////////
function normalizeAnswers(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;

  Object.entries(raw).forEach(([sectionId, fields]) => {
    if (!ID_PATTERN.test(sectionId) || !fields || typeof fields !== "object" || Array.isArray(fields)) return;
    const clean = {};
    Object.entries(fields).forEach(([fieldId, text]) => {
      if (ID_PATTERN.test(fieldId) && typeof text === "string") clean[fieldId] = text.slice(0, MAX_ANSWER_CHARS);
    });
    out[sectionId] = clean;
  });
  return out;
}

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeTabs
//  Inputs: raw (a stored tabs value)
//  Outputs: [{ id, sectionId, title, order, html }] sorted by order, with
//    unusable entries and repeated ids dropped and the HTML sanitized
///////////////////////////////////////////////////////////////////////////
function normalizeTabs(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const tabs = [];

  raw.forEach((t, i) => {
    if (!t || typeof t !== "object") return;
    if (typeof t.id !== "string" || !ID_PATTERN.test(t.id) || seen.has(t.id)) return;
    if (typeof t.sectionId !== "string" || !ID_PATTERN.test(t.sectionId)) return;
    seen.add(t.id);
    tabs.push({
      id: t.id,
      sectionId: t.sectionId,
      title: (typeof t.title === "string" ? t.title.replace(/\s+/g, " ").trim().slice(0, MAX_TAB_TITLE) : "") || "Untitled",
      order: Number.isFinite(t.order) ? t.order : i,
      html: sanitizeHtml(typeof t.html === "string" ? t.html : "")
    });
  });

  return tabs.sort((a, b) => a.order - b.order).map((t, i) => ({ ...t, order: i }));
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildTabs
//  Inputs: template (a document's template snapshot), mainHtml (the text
//    already in the editor)
//  Outputs: One tab per section, named after it, in order. If mainHtml has
//    text, a "Draft" tab holding it comes first.
///////////////////////////////////////////////////////////////////////////
function buildTabs(template, mainHtml) {
  const tabs = [];
  if (!isBlankHtml(mainHtml)) {
    tabs.push({ id: tabIdFor(DRAFT_ID), sectionId: DRAFT_ID, title: "Draft", order: 0, html: sanitizeHtml(mainHtml) });
  }
  (template && Array.isArray(template.sections) ? template.sections : []).forEach(section => {
    tabs.push({
      id: tabIdFor(section.id),
      sectionId: section.id,
      title: section.name,
      order: tabs.length,
      html: ""
    });
  });
  return tabs;
}

///////////////////////////////////////////////////////////////////////////
//  Function: sectionPoints
//  Inputs: section, answers (outlineAnswers)
//  Outputs: [{ number, label, text }] the student's non-empty answers for
//    the section, in template order, numbered from 1
///////////////////////////////////////////////////////////////////////////
function sectionPoints(section, answers) {
  if (!section) return [];
  const mine = (answers && answers[section.id]) || {};
  const points = [];
  section.fields.forEach(field => {
    const text = typeof mine[field.id] === "string" ? mine[field.id].trim() : "";
    if (text) points.push({ number: points.length + 1, label: field.label, text });
  });
  return points;
}

///////////////////////////////////////////////////////////////////////////
//  Function: firstAnswer
//  Inputs: section, answers
//  Outputs: The first non-empty answer of the section, or ""
///////////////////////////////////////////////////////////////////////////
function firstAnswer(section, answers) {
  const points = sectionPoints(section, answers);
  return points.length ? points[0].text : "";
}

///////////////////////////////////////////////////////////////////////////
//  Function: filledCount
//  Inputs: section, answers
//  Outputs: { filled, total } for the "3 of 5 filled" label
///////////////////////////////////////////////////////////////////////////
function filledCount(section, answers) {
  return { filled: sectionPoints(section, answers).length, total: section.fields.length };
}

///////////////////////////////////////////////////////////////////////////
//  Function: emptySections
//  Inputs: template, answers
//  Outputs: The sections with no answers at all
///////////////////////////////////////////////////////////////////////////
function emptySections(template, answers) {
  return (template ? template.sections : []).filter(s => sectionPoints(s, answers).length === 0);
}

///////////////////////////////////////////////////////////////////////////
//  Function: lastSentence
//  Inputs: text (plain text of a tab)
//  Outputs: Its last sentence (at most 800 characters), or "". It looks at
//    the last non-empty paragraph. This only prefills a box the student can
//    edit, so a rough splitter is enough.
///////////////////////////////////////////////////////////////////////////
function lastSentence(text) {
  const lines = String(text || "").split("\n").map(l => l.trim()).filter(Boolean);
  if (!lines.length) return "";
  const last = lines[lines.length - 1];
  const pieces = last.match(/[^.!?]+[.!?]+["\u201d')\]]*|[^.!?]+$/g) || [last];
  const sentence = pieces[pieces.length - 1].trim();
  return sentence.slice(-800).trim();
}

///////////////////////////////////////////////////////////////////////////
//  Function: mergeTabs
//  Inputs: tabs (with html), draftPlacement ("start" | "end" | "omit")
//  Outputs: { html, includedHtml: [string] }: the merged essay in tab order,
//    skipping empty tabs. The Draft tab goes first, last, or out, as asked.
//    A Draft tab is never placed by its position in the list.
///////////////////////////////////////////////////////////////////////////
function mergeTabs(tabs, draftPlacement = "end") {
  const sectionTabs = tabs.filter(t => t.sectionId !== DRAFT_ID);
  const draft = tabs.find(t => t.sectionId === DRAFT_ID);

  const ordered = [];
  if (draft && draftPlacement === "start") ordered.push(draft);
  ordered.push(...sectionTabs);
  if (draft && draftPlacement === "end") ordered.push(draft);

  const includedHtml = ordered.map(t => sanitizeHtml(t.html || "")).filter(html => !isBlankHtml(html));
  return { html: includedHtml.join(""), includedHtml };
}

///////////////////////////////////////////////////////////////////////////
//  Function: verifyMerge
//  Inputs: mergedText (plain text of the merged essay), includedHtml
//  Outputs: true if the merged text is exactly the tabs' text, in order.
//    Compared by length and content, so a lost or duplicated paragraph is
//    caught before anything is written.
///////////////////////////////////////////////////////////////////////////
function verifyMerge(mergedText, includedHtml) {
  const expected = includedHtml.map(plainTextOf).join("\n");
  return mergedText === expected && mergedText.length === expected.length;
}

export {
  DRAFT_ID,
  MAX_ANSWER_CHARS,
  tabIdFor,
  isBlankHtml,
  normalizeStage,
  normalizeAnswers,
  normalizeTabs,
  buildTabs,
  sectionPoints,
  firstAnswer,
  filledCount,
  emptySections,
  lastSentence,
  mergeTabs,
  verifyMerge
};