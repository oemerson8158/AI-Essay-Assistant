///////////////////////////////////////////////////////////////////////////
// exporters.js
//  Word and PDF export (Architecture 7.11, Build Plan 11.1 and 11.2).
//
//  Both exports start from one "export model": the essay as a list of
//  paragraphs, each with a role and its runs of text. Every number (font,
//  spacing, indents, margins, page breaks) comes from formatRules.js, the
//  same data the Format tab uses.
//
//  An essay that hasn't been formatted is exported with the chosen style's
//  body rules, and no header block or title page is added.
//
//  Exporting never changes the document.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { getRules, styleVars, CONTENT_ROLES, GENERATED_ROLES } from "./formatRules.js";
import { sanitizeHtml } from "./sanitize.js";

// The browser build of docx, pinned. It defines the global `docx`.
const DOCX_URL = "https://cdn.jsdelivr.net/npm/docx@9.7.1/dist/index.iife.js";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const TWIPS_PER_INCH = 1440;
const PAGE_WIDTH = 8.5 * TWIPS_PER_INCH;     // US Letter
const PAGE_HEIGHT = 11 * TWIPS_PER_INCH;

const KNOWN_ROLES = new Set([...CONTENT_ROLES, ...GENERATED_ROLES, "tptitleend"]);
const ENDS_TITLE_PAGE = new Set(["tpend", "tptitleend"]);
const HEADING_ROLES = new Set(["h1", "h2", "h3"]);

const inches = n => Math.round(n * TWIPS_PER_INCH);
const points = n => Math.round(n * 20);

///////////////////////////////////////////////////////////////////////////
//  Function: readRuns
//  Inputs: element (one paragraph)
//  Outputs: [{ text, bold, italic, underline } | { br: true }]
//  Summary: Removes characters Word's XML can't hold, and the trailing <br>
//    a browser keeps at the end of an editable line.
///////////////////////////////////////////////////////////////////////////
function readRuns(element) {
  const runs = [];

  const walk = (node, marks) => {
    if (node.nodeType === 3) {
      const text = node.nodeValue
        .replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, "")
        .replace(/[\n\u00a0]/g, " ");
      if (text) runs.push({ text, ...marks });
      return;
    }
    if (node.nodeType !== 1) return;

    const tag = node.localName;
    if (tag === "br") { runs.push({ br: true }); return; }

    const next = {
      bold: marks.bold || tag === "b" || tag === "strong",
      italic: marks.italic || tag === "i" || tag === "em",
      underline: marks.underline || tag === "u"
    };
    node.childNodes.forEach(child => walk(child, next));
  };

  element.childNodes.forEach(child => walk(child, { bold: false, italic: false, underline: false }));
  while (runs.length && runs[runs.length - 1].br) runs.pop();
  return runs;
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildExportModel
//  Inputs: html (the essay), styleId
//  Outputs: [{ role, runs, pageBreakBefore }]
//  Summary: A paragraph's role is its data-role. Without one (never
//    formatted, or typed since) it comes from the tag, else "body".
///////////////////////////////////////////////////////////////////////////
function buildExportModel(html, styleId) {
  const rules = getRules(styleId);
  const parsed = new DOMParser().parseFromString(sanitizeHtml(html || ""), "text/html");
  let breakNext = false;

  return Array.from(parsed.body.children).map((el, index) => {
    const marked = el.getAttribute("data-role");
    const byTag = HEADING_ROLES.has(el.localName) || el.localName === "blockquote" ? el.localName : "body";
    const role = marked && KNOWN_ROLES.has(marked) ? marked : byTag;

    const pageBreakBefore = index > 0 && (breakNext || (role === "refsTitle" && rules.refs.newPage));
    breakNext = ENDS_TITLE_PAGE.has(role);

    return { role, runs: readRuns(el), pageBreakBefore };
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: paragraphStyle
//  Inputs: role, previousRole, rules
//  Outputs: The role's look, mirroring the role rules in editor.css:
//    { align, bold, italic, line, before, after, left, firstLine, hanging }
//    (before and after in twips, indents in twips, line as a multiple)
///////////////////////////////////////////////////////////////////////////
function paragraphStyle(role, previousRole, rules) {
  const { body, blockquote: quote, refs, front } = rules;
  const base = {
    align: "left", bold: false, italic: false, line: body.lineSpacing,
    before: points(body.spaceBeforePt), after: points(body.spaceAfterPt),
    left: 0, firstLine: 0, hanging: 0
  };
  const frontBase = { ...base, align: front.align, line: front.lineSpacing, before: 0, after: 0 };

  if (role === "title") return { ...base, ...rules.title, before: 0 };
  if (HEADING_ROLES.has(role)) return { ...base, ...rules.headings[role] };

  if (role === "blockquote") {
    return {
      ...base, line: quote.lineSpacing, left: inches(quote.indentIn),
      before: points(quote.spaceBeforePt), after: points(quote.spaceAfterPt)
    };
  }
  if (role === "refsTitle") {
    return { ...base, align: refs.align, bold: refs.bold, line: refs.lineSpacing, before: 0, after: 0 };
  }
  if (role === "refEntry") {
    const hang = inches(refs.hangingIndentIn);
    return { ...base, line: refs.lineSpacing, before: 0, after: points(refs.spaceBetweenPt), left: hang, hanging: hang };
  }
  if (role === "hdrline") return frontBase;
  if (role === "tptitle" || role === "tptitleend") {
    return { ...frontBase, bold: front.titleBold === true, before: inches(front.titleOffsetIn || 0) };
  }
  if (role === "tpline" || role === "tpend") {
    return { ...frontBase, before: previousRole === "tptitle" ? inches(front.titleGapIn || 0) : 0 };
  }

  return { ...base, firstLine: inches(body.firstLineIndentIn) };
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildDocx
//  Inputs: lib (the docx library), html, styleId
//  Outputs: A docx Document
///////////////////////////////////////////////////////////////////////////
function buildDocx(lib, html, styleId) {
  const rules = getRules(styleId);
  const { AlignmentType, Document, HeadingLevel, Paragraph, TextRun } = lib;
  const size = rules.sizePt * 2; // half-points
  const headings = { h1: HeadingLevel.HEADING_1, h2: HeadingLevel.HEADING_2, h3: HeadingLevel.HEADING_3 };
  const model = buildExportModel(html, styleId);

  const children = model.map((p, i) => {
    const s = paragraphStyle(p.role, i ? model[i - 1].role : "", rules);

    let pendingBreaks = 0;
    const runs = [];
    p.runs.forEach(run => {
      if (run.br) { pendingBreaks++; return; }
      runs.push(new TextRun({
        text: run.text,
        bold: s.bold || run.bold,
        italics: s.italic || run.italic,
        underline: run.underline ? {} : undefined,
        break: pendingBreaks || undefined
      }));
      pendingBreaks = 0;
    });

    return new Paragraph({
      children: runs,
      heading: headings[p.role],
      alignment: s.align === "center" ? AlignmentType.CENTER : AlignmentType.LEFT,
      pageBreakBefore: p.pageBreakBefore,
      keepNext: HEADING_ROLES.has(p.role) || p.role === "refsTitle",
      spacing: { before: s.before, after: s.after, line: Math.round(s.line * 240), lineRule: "auto" },
      indent: s.hanging
        ? { left: s.left, hanging: s.hanging }
        : { left: s.left, firstLine: s.firstLine }
    });
  });

  // Word's built-in heading styles are blue and a different font; make them
  // match the essay. They stay real headings, so Word's navigation lists them.
  const headingStyle = { run: { font: rules.font, size, color: "000000" } };
  const margin = inches(rules.marginsIn);

  return new Document({
    styles: {
      default: {
        document: { run: { font: rules.font, size } },
        heading1: headingStyle,
        heading2: headingStyle,
        heading3: headingStyle
      }
    },
    sections: [{
      properties: {
        page: {
          size: { width: PAGE_WIDTH, height: PAGE_HEIGHT },
          margin: { top: margin, right: margin, bottom: margin, left: margin }
        }
      },
      children
    }]
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: fileName
//  Inputs: title, extension
//  Outputs: A safe file name made from the document's title
///////////////////////////////////////////////////////////////////////////
function fileName(title, extension) {
  const safe = String(title || "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 80)
    .trim();
  return `${safe || "Essay"}${extension ? `.${extension}` : ""}`;
}

let loading = null;

///////////////////////////////////////////////////////////////////////////
//  Function: loadDocxLibrary
//  Outputs: Promise of the docx library, loaded once. A failed load can be
//    retried. Call it early (when the menu opens) so a download is quick.
///////////////////////////////////////////////////////////////////////////
function loadDocxLibrary() {
  if (globalThis.docx) return Promise.resolve(globalThis.docx);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = DOCX_URL;
      script.onload = () => (globalThis.docx ? resolve(globalThis.docx) : reject(new Error("docx missing")));
      script.onerror = () => reject(new Error("docx didn't load"));
      document.head.appendChild(script);
    }).catch(err => {
      loading = null;
      throw err;
    });
  }
  return loading;
}

///////////////////////////////////////////////////////////////////////////
//  Function: exportWord
//  Inputs: { html, styleId, title }
//  Outputs: Promise; downloads the .docx
///////////////////////////////////////////////////////////////////////////
async function exportWord({ html, styleId, title }) {
  const lib = await loadDocxLibrary();
  const packed = await lib.Packer.toBlob(buildDocx(lib, html, styleId));
  const url = URL.createObjectURL(new Blob([packed], { type: DOCX_MIME }));

  const link = document.createElement("a");
  link.href = url;
  link.download = fileName(title, "docx");
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000); // Safari reads it late
}

///////////////////////////////////////////////////////////////////////////
//  Function: preparePrint
//  Inputs: { html, styleId }
//  Outputs: Fills #print-root with the essay, which print.css shows in place
//    of the app. It is hidden on screen.
//  Summary: It is deliberately not removed on "afterprint": iPad Safari can
//    fire that before the preview has been drawn.
///////////////////////////////////////////////////////////////////////////
function preparePrint({ html, styleId }) {
  let root = document.getElementById("print-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "print-root";
    document.body.appendChild(root);
  }
  root.textContent = "";

  const sheet = document.createElement("div");
  sheet.className = `ed-editor fmt-on fmt-${getRules(styleId).id}`;
  Object.entries(styleVars(styleId)).forEach(([name, value]) => sheet.style.setProperty(name, value));

  buildExportModel(html, styleId).forEach(p => {
    const tag = HEADING_ROLES.has(p.role) || p.role === "blockquote" ? p.role : "p";
    const el = document.createElement(tag);
    el.setAttribute("data-role", p.role);

    p.runs.forEach(run => {
      if (run.br) { el.appendChild(document.createElement("br")); return; }
      let node = document.createTextNode(run.text);
      [["underline", "u"], ["italic", "i"], ["bold", "b"]].forEach(([mark, wrap]) => {
        if (!run[mark]) return;
        const outer = document.createElement(wrap);
        outer.appendChild(node);
        node = outer;
      });
      el.appendChild(node);
    });
    if (!p.runs.length) el.appendChild(document.createElement("br"));
    sheet.appendChild(el);
  });

  root.appendChild(sheet);
  document.documentElement.classList.add("print-essay");
}

///////////////////////////////////////////////////////////////////////////
//  Function: clearPrint
//  Outputs: Removes the print copy (when the document is closed)
///////////////////////////////////////////////////////////////////////////
function clearPrint() {
  const root = document.getElementById("print-root");
  if (root) root.remove();
  document.documentElement.classList.remove("print-essay");
}

export { DOCX_URL, buildExportModel, paragraphStyle, buildDocx, fileName, loadDocxLibrary, exportWord, preparePrint, clearPrint };