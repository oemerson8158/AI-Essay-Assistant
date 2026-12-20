///////////////////////////////////////////////////////////////////////////
// formatRules.js
//  The four formatting styles as data (Architecture 7.8, Build Plan 9.1).
//
//  This file is the one place the numbers live: fonts, sizes, line spacing,
//  indents, how headings look, what the title page holds, what the reference
//  list is called. The Format tab feeds them to the editor's CSS as custom
//  properties (styleVars below), and the Word export in Phase 11 reads the
//  same data, so the screen and the exported file cannot drift apart.
//
//  Units match Word's own so the exporter needs no conversion:
//    lineSpacing        a multiple of single spacing (2 = Word's "Double")
//    *In                inches
//    *Pt                points
//  On screen, Word's "single" for Times New Roman is 1.15 times the font
//  size, so CSS line-height is lineSpacing * FONT_LINE_FACTOR.
//
//  Checked against the Purdue OWL pages for MLA 9 (general format and Works
//  Cited), APA 7 (general format, student title page, reference list) and
//  Chicago/Turabian student papers. Harvard has no single authority, so its
//  numbers are a best-guess default (Architecture 12, item 5) and are easy to
//  change here.
//
//  No imports and no DOM: safe to load from a test page or the exporter.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

// Word's single line is about 1.15 x the size of Times New Roman.
const FONT_LINE_FACTOR = 1.15;

const FORMAT_STYLES = Object.freeze([
  { id: "mla", name: "MLA 9" },
  { id: "apa", name: "APA 7" },
  { id: "chicago", name: "Chicago" },
  { id: "harvard", name: "Harvard" }
]);

// Every role a paragraph can have. The first group are the student's own
// paragraphs; the second are paragraphs the app generates (data-generated).
const CONTENT_ROLES = Object.freeze(["title", "h1", "h2", "h3", "body", "blockquote", "refsTitle", "refEntry"]);
const GENERATED_ROLES = Object.freeze(["hdrline", "tptitle", "tpline", "tpend", "title"]);

// The Document details form: every field the data model keeps (Architecture
// 5, format.details). `max` caps the stored text.
const DETAIL_FIELDS = Object.freeze({
  title: { label: "Paper title", max: 200 },
  studentName: { label: "Your name", max: 100 },
  instructor: { label: "Instructor", max: 100 },
  course: { label: "Course", max: 120 },
  institution: { label: "School or department", max: 150 },
  date: { label: "Date", max: 40, kind: "date" }
});

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const times = "Times New Roman";

const RULES = {
  mla: {
    id: "mla",
    name: "MLA 9",
    font: times,
    sizePt: 12,
    marginsIn: 1,
    body: { lineSpacing: 2, firstLineIndentIn: 0.5, spaceBeforePt: 0, spaceAfterPt: 0, align: "left" },
    title: { align: "center", bold: false, italic: false },
    // The OWL suggests a five-level scheme: 1 bold, 2 italic, 3 centered bold.
    headings: {
      h1: { align: "left", bold: true, italic: false },
      h2: { align: "left", bold: false, italic: true },
      h3: { align: "center", bold: true, italic: false }
    },
    blockquote: { indentIn: 0.5, lineSpacing: 2, spaceBeforePt: 0, spaceAfterPt: 0, minWords: 40 },
    refs: { heading: "Works Cited", align: "center", bold: false, newPage: true, lineSpacing: 2, hangingIndentIn: 0.5, spaceBetweenPt: 0 },
    // Name, instructor, course, date at the top left; then a centered title.
    front: { kind: "header", lines: ["studentName", "instructor", "course", "date"], align: "left", lineSpacing: 2, titleInText: true },
    detailFields: ["title", "studentName", "instructor", "course", "date"],
    dateOrder: "dmy",
    notes: []
  },

  apa: {
    id: "apa",
    name: "APA 7",
    font: times,
    sizePt: 12,
    marginsIn: 1,
    body: { lineSpacing: 2, firstLineIndentIn: 0.5, spaceBeforePt: 0, spaceAfterPt: 0, align: "left" },
    title: { align: "center", bold: true, italic: false },
    headings: {
      h1: { align: "center", bold: true, italic: false },
      h2: { align: "left", bold: true, italic: false },
      h3: { align: "left", bold: true, italic: true }
    },
    blockquote: { indentIn: 0.5, lineSpacing: 2, spaceBeforePt: 0, spaceAfterPt: 0, minWords: 40 },
    refs: { heading: "References", align: "center", bold: true, newPage: true, lineSpacing: 2, hangingIndentIn: 0.5, spaceBetweenPt: 0 },
    // Student title page: bold centered title 3 to 4 lines down, a blank
    // line, then name, affiliation, course, instructor, date. The title is
    // repeated, bold and centered, on the first page of the text.
    front: {
      kind: "titlePage",
      lines: ["studentName", "institution", "course", "instructor", "date"],
      align: "center",
      lineSpacing: 2,
      titleBold: true,
      titleOffsetIn: 1.1,
      titleGapIn: 0.4,
      titleInText: true
    },
    detailFields: ["title", "studentName", "institution", "course", "instructor", "date"],
    dateOrder: "mdy",
    notes: []
  },

  chicago: {
    id: "chicago",
    name: "Chicago",
    font: times,
    sizePt: 12,
    marginsIn: 1,
    body: { lineSpacing: 2, firstLineIndentIn: 0.5, spaceBeforePt: 0, spaceAfterPt: 0, align: "left" },
    title: { align: "center", bold: true, italic: false },
    headings: {
      h1: { align: "center", bold: true, italic: false },
      h2: { align: "center", bold: false, italic: false },
      h3: { align: "left", bold: true, italic: false }
    },
    // Turabian: block quotes are single-spaced, indented, with a blank line
    // before and after.
    blockquote: { indentIn: 0.5, lineSpacing: 1, spaceBeforePt: 12, spaceAfterPt: 12, minWords: 100 },
    refs: { heading: "Bibliography", align: "center", bold: true, newPage: true, lineSpacing: 1, hangingIndentIn: 0.5, spaceBetweenPt: 12 },
    // Title about a third of the way down, name and class details about two
    // thirds of the way down, all centered, on a page of their own.
    front: {
      kind: "titlePage",
      lines: ["studentName", "course", "instructor", "date"],
      align: "center",
      lineSpacing: 2,
      titleBold: true,
      titleOffsetIn: 2.6,
      titleGapIn: 2.5,
      titleInText: false
    },
    detailFields: ["title", "studentName", "course", "instructor", "date"],
    dateOrder: "mdy",
    notes: ["Footnotes aren't supported yet, so add them in your word processor after exporting."]
  },

  harvard: {
    id: "harvard",
    name: "Harvard",
    font: times,
    sizePt: 12,
    marginsIn: 1,
    body: { lineSpacing: 1.5, firstLineIndentIn: 0, spaceBeforePt: 0, spaceAfterPt: 10, align: "left" },
    title: { align: "center", bold: true, italic: false },
    headings: {
      h1: { align: "left", bold: true, italic: false },
      h2: { align: "left", bold: true, italic: true },
      h3: { align: "left", bold: false, italic: true }
    },
    blockquote: { indentIn: 0.5, lineSpacing: 1, spaceBeforePt: 6, spaceAfterPt: 12, minWords: 30 },
    refs: { heading: "Reference list", align: "left", bold: true, newPage: true, lineSpacing: 1.5, hangingIndentIn: 0.5, spaceBetweenPt: 6 },
    front: {
      kind: "titlePage",
      lines: ["studentName", "institution", "course", "instructor", "date"],
      align: "center",
      lineSpacing: 1.5,
      titleBold: true,
      titleOffsetIn: 2.2,
      titleGapIn: 1.2,
      titleInText: false
    },
    detailFields: ["title", "studentName", "institution", "course", "instructor", "date"],
    dateOrder: "dmy",
    notes: ["Harvard layouts vary from school to school. These are common defaults, so check your assignment sheet."]
  }
};

///////////////////////////////////////////////////////////////////////////
//  Function: deepFreeze
//  Inputs: value
//  Outputs: The same value, frozen all the way down, so nothing can change
//    the rules by accident
///////////////////////////////////////////////////////////////////////////
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}
deepFreeze(RULES);

///////////////////////////////////////////////////////////////////////////
//  Function: isStyleId
//  Inputs: id
//  Outputs: true if id is one of the four styles
///////////////////////////////////////////////////////////////////////////
function isStyleId(id) {
  return typeof id === "string" && Object.prototype.hasOwnProperty.call(RULES, id);
}

///////////////////////////////////////////////////////////////////////////
//  Function: getRules
//  Inputs: styleId
//  Outputs: That style's rules (a frozen object). An unknown id gives MLA,
//    which is also the default for a new document.
///////////////////////////////////////////////////////////////////////////
function getRules(styleId) {
  return isStyleId(styleId) ? RULES[styleId] : RULES.mla;
}

///////////////////////////////////////////////////////////////////////////
//  Function: fieldsFor
//  Inputs: styleId
//  Outputs: [{ id, label, kind? }] the Document details fields this style
//    uses, in the order the form shows them. APA calls the school field its
//    "affiliation", which is what the label says.
///////////////////////////////////////////////////////////////////////////
function fieldsFor(styleId) {
  const rules = getRules(styleId);
  return rules.detailFields.map(id => {
    const field = DETAIL_FIELDS[id];
    let label = field.label;
    if (id === "institution" && rules.id === "apa") label = "Affiliation (school or department)";
    if (id === "instructor" && rules.id === "chicago") label = "Instructor (optional)";
    return { id, label, kind: field.kind };
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: emptyDetails
//  Inputs: None
//  Outputs: A details object with every field empty
///////////////////////////////////////////////////////////////////////////
function emptyDetails() {
  const details = {};
  Object.keys(DETAIL_FIELDS).forEach(id => { details[id] = ""; });
  return details;
}

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeFormat
//  Inputs: raw (a document's `format` field, from Firestore or a backup)
//  Outputs: { styleId, details } with a known style and every detail a
//    capped string. A damaged or missing value gives the defaults, so it can
//    never break the screen.
///////////////////////////////////////////////////////////////////////////
function normalizeFormat(raw) {
  const details = emptyDetails();
  const source = raw && typeof raw === "object" && raw.details && typeof raw.details === "object" ? raw.details : {};

  Object.entries(DETAIL_FIELDS).forEach(([id, field]) => {
    const value = source[id];
    if (typeof value === "string") details[id] = value.replace(/[\r\n\t]+/g, " ").trim().slice(0, field.max);
  });

  return { styleId: raw && isStyleId(raw.styleId) ? raw.styleId : "mla", details };
}

///////////////////////////////////////////////////////////////////////////
//  Function: formatDetailDate
//  Inputs: value (an ISO date such as "2027-03-03", or any other text),
//    styleId
//  Outputs: The date as the style writes it: MLA and Harvard "3 March
//    2027", APA and Chicago "March 3, 2027". Text that isn't an ISO date
//    (for example "Spring 2027") comes back as it was typed.
///////////////////////////////////////////////////////////////////////////
function formatDetailDate(value, styleId) {
  const text = typeof value === "string" ? value.trim() : "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return text;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return text;

  return getRules(styleId).dateOrder === "dmy"
    ? `${day} ${MONTHS[month - 1]} ${year}`
    : `${MONTHS[month - 1]} ${day}, ${year}`;
}

///////////////////////////////////////////////////////////////////////////
//  Function: blockQuoteMinWords
//  Inputs: styleId
//  Outputs: The number of words from which a quotation is set off as a
//    block quote in this style
///////////////////////////////////////////////////////////////////////////
function blockQuoteMinWords(styleId) {
  return getRules(styleId).blockquote.minWords;
}

///////////////////////////////////////////////////////////////////////////
//  Function: styleVars
//  Inputs: styleId
//  Outputs: An object of CSS custom properties ({ "--fmt-size": "12pt",
//    ... }) describing the style. editorShell.js sets them on the editor
//    element, and editor.css's role rules read them, so this file stays the
//    only place the numbers are written.
///////////////////////////////////////////////////////////////////////////
function styleVars(styleId) {
  const r = getRules(styleId);
  const line = n => String(Math.round(n * FONT_LINE_FACTOR * 1000) / 1000);
  const weight = bold => (bold ? "bold" : "normal");
  const slant = italic => (italic ? "italic" : "normal");

  const vars = {
    "--fmt-font": `"${r.font}", Times, serif`,
    "--fmt-size": `${r.sizePt}pt`,

    "--fmt-body-line": line(r.body.lineSpacing),
    "--fmt-body-indent": `${r.body.firstLineIndentIn}in`,
    "--fmt-body-before": `${r.body.spaceBeforePt}pt`,
    "--fmt-body-after": `${r.body.spaceAfterPt}pt`,

    "--fmt-title-align": r.title.align,
    "--fmt-title-weight": weight(r.title.bold),
    "--fmt-title-style": slant(r.title.italic),

    "--fmt-bq-indent": `${r.blockquote.indentIn}in`,
    "--fmt-bq-line": line(r.blockquote.lineSpacing),
    "--fmt-bq-before": `${r.blockquote.spaceBeforePt}pt`,
    "--fmt-bq-after": `${r.blockquote.spaceAfterPt}pt`,

    "--fmt-refs-align": r.refs.align,
    "--fmt-refs-weight": weight(r.refs.bold),
    "--fmt-refs-line": line(r.refs.lineSpacing),
    "--fmt-refs-hang": `${r.refs.hangingIndentIn}in`,
    "--fmt-refs-gap": `${r.refs.spaceBetweenPt}pt`,

    "--fmt-front-align": r.front.align,
    "--fmt-front-line": line(r.front.lineSpacing),
    "--fmt-tp-weight": weight(r.front.titleBold === true),
    "--fmt-tp-offset": `${r.front.titleOffsetIn || 0}in`,
    "--fmt-tp-gap": `${r.front.titleGapIn || 0}in`
  };

  ["h1", "h2", "h3"].forEach(level => {
    const h = r.headings[level];
    vars[`--fmt-${level}-align`] = h.align;
    vars[`--fmt-${level}-weight`] = weight(h.bold);
    vars[`--fmt-${level}-style`] = slant(h.italic);
  });

  return vars;
}

export {
  FONT_LINE_FACTOR,
  FORMAT_STYLES,
  CONTENT_ROLES,
  GENERATED_ROLES,
  DETAIL_FIELDS,
  RULES,
  isStyleId,
  getRules,
  fieldsFor,
  emptyDetails,
  normalizeFormat,
  formatDetailDate,
  blockQuoteMinWords,
  styleVars
};