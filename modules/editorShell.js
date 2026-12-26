///////////////////////////////////////////////////////////////////////////
// editorShell.js
//  The document editor screen (Architecture 6.5): the layout, and the glue
//  that connects the pieces built in the other editor modules.
//
//    Top bar      Home, the inline title, the save status, Save, Export
//                 (not built yet), and "?"
//    Toolbar row  Bold, Italic, Underline, the Pageless / Page toggle, and
//                 a live word count (the selection's count while text is
//                 selected)
//    Left sidebar starts minimized and empty; Phase 6 fills it with the
//                 document's tabs (leftSidebar.js) and, in the revision
//                 stage, a Return to tabs button
//    Editor       the typing area (richText.js), in pageless or page view
//                 (pageView.js)
//    Right sidebar four tabs (Outline, Format, Material, Citations; the
//                 panels are filled in Phases 6 to 9) and a "?" row
//
//  Layout. At 1000 px and wider all three panes show, and a draggable
//  splitter (pointer events, so a finger works on an iPad) sets the right
//  sidebar's width, 280 px up to 60% of the screen, remembered per device
//  and reset by a double-click or double-tap. Below 1000 px (an iPad in
//  portrait) the editor takes the full width and both sidebars become
//  slide-over drawers opened from edge buttons, one at a time. The height
//  follows the visual viewport, so the software keyboard never covers the
//  caret.
//
//  Saving is autosave.js: it is told about every change, and this module
//  gives it the functions it needs (read the editor, save with a revision
//  check, ask what to do about a conflict). The Home button asks "Have you
//  saved your work?" only when something is unsaved.
//
//  The document opens when something emits OPEN_DOCUMENT (the Home screen).
//  Only the id is trusted: the record is read again from Firestore. If a
//  newer local backup exists (the tab was killed before saving), the
//  student is asked whether to restore it.
//
//  Phase 6 adds the document's stages (Architecture 6.6): "drafting" (one
//  editor), "tabs" (one editor per outline section, tabEditors.js) and
//  "revision" (the tabs merged back into one editor). Apply to Document,
//  Progress to Revision Stage, and Return to tabs live in the "Stages"
//  section below; the rules they follow (building tabs, merging, checking the
//  merge) are plain functions in tabsModel.js.
//
//  Later phases reach this module through editorApi at the bottom.
//
//  Untrusted text (the title, error messages) only enters the page through
//  textContent or the value property.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { state, setState, on, emit, EVENTS } from "./state.js";
import { showScreen } from "./router.js";
import { openModal, closeModal } from "./modal.js";
import {
  getDocumentRecord,
  saveDocumentWithRevision,
  renameDocumentRecord,
  createDocumentRecord,
  commitStageChange,
  getLatestSnapshot,
  listUserTemplates,
  getTemplateRecord
} from "./firebase.js";
import { createRichText } from "./richText.js";
import { toggleFormat, formatState } from "./commands.js";
import { createPageView } from "./pageView.js";
import { createAutosave, readBackup, backupIsNewer, backupKeyFor } from "./autosave.js";
import { countWords } from "./wordCount.js";
import { confirmDialog } from "./modal.js";
import { createTabEditors } from "./tabEditors.js";
import { createOutlineTab } from "./outlineTab.js";
import { createLeftSidebar } from "./leftSidebar.js";
import { createMaterialTab } from "./materialTab.js";
import { createCitationsTab } from "./citationsTab.js";
import { createFormatTab } from "./formatTab.js";
import { normalizeFormat, isStyleId, styleVars, FORMAT_STYLES, DETAIL_FIELDS } from "./formatRules.js";
import { hasFormatting } from "./formatApply.js";
import { createArgumentAnalysis } from "./argumentAnalysis.js";
import { createHighlighter } from "./argumentHighlight.js";
import { splitEssay } from "./argumentModel.js";
import { createExportMenu } from "./exportMenu.js";
import { categoryAllowsArgumentAnalysis } from "./defaultTemplates.js";
import { normalizeLoadedTemplate } from "./templateOps.js";
import { copyAllSources, listSavedSources, removeSource } from "./sourceStore.js";
import {
  DRAFT_ID,
  isBlankHtml,
  normalizeStage,
  normalizeAnswers,
  normalizeTabs,
  buildTabs,
  emptySections,
  mergeTabs,
  verifyMerge
} from "./tabsModel.js";

const WIDE_QUERY = "(min-width: 1000px)";
const RIGHT_MIN = 280;
const RIGHT_DEFAULT = 360;
const RIGHT_MAX_FRACTION = 0.6;
const RIGHT_WIDTH_KEY = "essayAssistant.rightWidth";
const MAX_TITLE_CHARS = 120;
const DOUBLE_TAP_MS = 350;
const KEY_STEP = 16;

// The right sidebar's tabs. `help` is the key of the "?" tutorial for the tab.
const TABS = [
  { id: "outline", label: "Outline", help: "outline", note: "Loading the outline\u2026" },
  { id: "format", label: "Format", help: "format", note: "Loading the format options\u2026" },
  { id: "material", label: "Material", help: "material", note: "Loading your sources\u2026" },
  { id: "citations", label: "Citations", help: "citations", note: "The Citations tab is built in Phase 8." }
];

// Everything about the open document and the screen.
const ed = {
  built: false,
  docId: null,
  title: "",
  revision: 0,
  openToken: 0,
  autosave: null,
  rich: null,
  pageView: null,
  leftOpen: false,
  rightOpen: false,
  activeTab: "outline",
  rightWidth: RIGHT_DEFAULT,
  wasWide: null,
  wordTimer: null,

  // Phase 6: the document's stage and what goes with it
  stage: "drafting",        // "drafting" | "tabs" | "revision"
  template: null,           // the document's own copy of its template
  outlineAnswers: {},       // { [sectionId]: { [fieldId]: text } }
  tabs: [],                 // [{ id, sectionId, title, order, html }]; html is only the starting text, the editors hold the live text
  activeTabId: null,
  tabEditors: null,
  outline: null,            // outlineTab.js controller
  leftSidebar: null,        // leftSidebar.js controller
  material: null,           // materialTab.js controller (Phase 7)
  citations: null,          // citationsTab.js controller (Phase 7)
  formatTab: null,          // formatTab.js controller (Phase 9)
  exportMenu: null,         // exportMenu.js controller (Phase 11)
  analysis: null,           // argumentAnalysis.js controller (Phase 10)
  analysisToken: null,      // the open token the analysis panel was last reset for
  highlighter: null,        // argumentHighlight.js overlay on the sheet (Phase 10)
  format: normalizeFormat(null), // { styleId, details } saved with the document
  formatted: false,         // the essay carries roles (data-role), so a style is applied
  lastFormattedHtml: null,  // the essay as Format/Undo last left it, to tell whether it was edited since
  leftRefreshTimer: null,
  transitioning: false      // a stage change is running
};

let ui = {};               // the elements buildDom() makes, by name
const cleanups = [];       // functions that undo what initEditor() set up

///////////////////////////////////////////////////////////////////////////
//  Function: h
//  Inputs: tag, props (attributes; "class" and "text" are special),
//    children (elements or strings)
//  Outputs: A new element. Strings become text nodes, so nothing is parsed
//    as HTML.
///////////////////////////////////////////////////////////////////////////
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null || value === false) return;
    if (key === "class") el.className = value;
    else if (key === "text") el.textContent = value;
    else el.setAttribute(key, value === true ? "" : String(value));
  });
  children.flat().forEach(child => {
    if (child === null || child === undefined || child === false) return;
    el.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  });
  return el;
}

///////////////////////////////////////////////////////////////////////////
//  Function: isWide
//  Inputs: None
//  Outputs: true at 1000 px and wider (all three panes show)
///////////////////////////////////////////////////////////////////////////
function isWide() {
  if (typeof window.matchMedia === "function") return window.matchMedia(WIDE_QUERY).matches;
  return window.innerWidth >= 1000;
}

///////////////////////////////////////////////////////////////////////////
//  Function: isTouchDevice
//  Inputs: None
//  Outputs: true if the main pointer is a finger (an iPad), where focusing
//    the editor on its own would pop up the keyboard
///////////////////////////////////////////////////////////////////////////
function isTouchDevice() {
  return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

///////////////////////////////////////////////////////////////////////////
//  Function: formatWords
//  Inputs: n
//  Outputs: "1 word" or "12 words"
///////////////////////////////////////////////////////////////////////////
function formatWords(n) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "word" : "words"}`;
}

///////////////////////////////////////////////////////////////////////////
// Building the screen
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: makeToolbarButton
//  Inputs: { command, label, glyph (element or text) }
//  Outputs: A format button. It handles pointerdown (and mousedown) with
//    preventDefault so tapping it never takes focus from the editor or
//    collapses the selection, which is a known iPad problem.
///////////////////////////////////////////////////////////////////////////
function makeToolbarButton({ command, label, glyph }) {
  const btn = h("button", {
    type: "button",
    class: "ed-tool",
    "data-cmd": command,
    "aria-pressed": "false",
    "aria-label": label,
    title: label
  }, glyph);

  const keepFocus = (e) => e.preventDefault();
  btn.addEventListener("pointerdown", keepFocus);
  btn.addEventListener("mousedown", keepFocus);
  btn.addEventListener("click", () => applyFormat(command));
  return btn;
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildTopBar
//  Inputs: None
//  Outputs: The top bar element
///////////////////////////////////////////////////////////////////////////
function buildTopBar() {
  ui.home = h("button", { type: "button", class: "btn-secondary ed-home", id: "ed-home", text: "\u2190 Home" });
  ui.home.addEventListener("click", requestLeave);

  ui.title = h("input", {
    type: "text",
    id: "ed-title",
    class: "ed-title",
    maxlength: MAX_TITLE_CHARS,
    "aria-label": "Document title",
    autocomplete: "off",
    spellcheck: "false"
  });
  ui.title.addEventListener("blur", commitTitle);
  ui.title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ui.title.blur();
    } else if (e.key === "Escape") {
      e.preventDefault();
      ui.title.value = ed.title;
      ui.title.blur();
    }
  });

  ui.status = h("span", { class: "ed-status", id: "ed-status", role: "status", "aria-live": "polite", "data-state": "saved", text: "Saved" });

  ui.save = h("button", { type: "button", class: "btn-primary ed-save", id: "ed-save", text: "Save" });
  ui.save.addEventListener("click", () => { if (ed.autosave) ed.autosave.saveNow({ reason: "manual" }); });

  ui.export = h("button", {
    type: "button",
    class: "btn-secondary ed-export",
    id: "ed-export",
    text: "Export",
    title: "Download as Word or PDF"
  });

  const help = h("button", {
    type: "button",
    class: "help-btn",
    "data-help": "editor",
    title: "How the editor works",
    "aria-label": "How the editor works",
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
    text: "?"
  });

  return h("header", { class: "ed-topbar" }, ui.home, ui.title, ui.status, ui.save, ui.export, help);
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildToolbar
//  Inputs: None
//  Outputs: The toolbar row: format buttons, the Pageless / Page toggle,
//    and the word count
///////////////////////////////////////////////////////////////////////////
function buildToolbar() {
  const bold = makeToolbarButton({ command: "bold", label: "Bold", glyph: h("b", { text: "B" }) });
  const italic = makeToolbarButton({ command: "italic", label: "Italic", glyph: h("i", { text: "I" }) });
  const underline = makeToolbarButton({ command: "underline", label: "Underline", glyph: h("u", { text: "U" }) });
  ui.tools = [bold, italic, underline];

  ui.modePageless = h("button", { type: "button", class: "view-toggle-btn", id: "ed-mode-pageless", "aria-pressed": "true", text: "Pageless" });
  ui.modePage = h("button", { type: "button", class: "view-toggle-btn", id: "ed-mode-page", "aria-pressed": "false", text: "Page" });
  ui.modePageless.addEventListener("click", () => ed.pageView.setMode("pageless"));
  ui.modePage.addEventListener("click", () => ed.pageView.setMode("page"));

  ui.words = h("span", { class: "ed-words", id: "ed-words", text: "0 words" });

  return h("div", { class: "ed-toolbar", role: "toolbar", "aria-label": "Formatting" },
    h("div", { class: "ed-tool-group" }, bold, italic, underline),
    h("div", { class: "view-toggle", role: "group", "aria-label": "Page view" }, ui.modePageless, ui.modePage),
    ui.words
  );
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildNotice
//  Inputs: None
//  Outputs: A bar under the toolbar for messages that need to be seen (a
//    save problem, a large document), with a Dismiss button. Hidden when
//    there is nothing to say.
///////////////////////////////////////////////////////////////////////////
function buildNotice() {
  ui.noticeText = h("span", { class: "ed-notice-text" });
  const dismiss = h("button", { type: "button", class: "ed-notice-dismiss", "aria-label": "Dismiss message", text: "\u2715" });
  dismiss.addEventListener("click", () => hideNotice());

  ui.notice = h("div", { class: "ed-notice", id: "ed-notice", role: "status" }, ui.noticeText, dismiss);
  ui.notice.hidden = true;
  return ui.notice;
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildLeftSidebar
//  Inputs: None
//  Outputs: { rail, panel } — the edge handle (in a rail) and the left
//    sidebar, which starts closed and empty
///////////////////////////////////////////////////////////////////////////
function buildLeftSidebar() {
  ui.leftHandle = h("button", {
    type: "button",
    class: "ed-handle ed-handle-left",
    id: "ed-left-handle",
    "aria-controls": "ed-left",
    "aria-expanded": "false",
    "aria-label": "Show the left sidebar",
    title: "Left sidebar"
  }, h("span", { class: "ed-handle-icon", "aria-hidden": "true", text: "\u203A" }));
  ui.leftHandle.addEventListener("click", () => setLeftOpen(!ed.leftOpen));

  const close = h("button", { type: "button", class: "ed-drawer-close", "aria-label": "Close the left sidebar", text: "\u2715 Close" });
  close.addEventListener("click", () => setLeftOpen(false));

  ui.leftContent = h("div", { class: "ed-left-content", id: "ed-left-content" });

  ui.left = h("aside", { class: "ed-left", id: "ed-left", "aria-label": "Left sidebar", "data-open": "false" }, close, ui.leftContent);

  return { rail: h("div", { class: "ed-left-rail" }, ui.leftHandle), panel: ui.left };
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildRightSidebar
//  Inputs: None
//  Outputs: { splitter, panel, handle } — the draggable splitter, the right
//    sidebar (four tabs, a "?" row, and the panels), and the edge handle
//    that opens it as a drawer on a narrow screen
///////////////////////////////////////////////////////////////////////////
function buildRightSidebar() {
  // ---- Splitter ----
  ui.splitter = h("div", {
    class: "ed-splitter",
    id: "ed-splitter",
    role: "separator",
    "aria-orientation": "vertical",
    "aria-label": "Resize the right sidebar",
    "aria-valuemin": String(RIGHT_MIN),
    "aria-valuenow": String(RIGHT_DEFAULT),
    tabindex: "0",
    title: "Drag to resize. Double-click or double-tap to reset."
  }, h("span", { class: "ed-splitter-grip", "aria-hidden": "true" }));
  wireSplitter(ui.splitter);

  // ---- Tabs ----
  ui.tabList = h("div", { class: "ed-tabs", role: "tablist", "aria-label": "Document tools" });
  ui.tabButtons = {};
  ui.tabPanels = {};

  TABS.forEach(tab => {
    const btn = h("button", {
      type: "button",
      class: "ed-tab",
      role: "tab",
      id: `ed-tab-${tab.id}`,
      "aria-controls": `ed-panel-${tab.id}`,
      "aria-selected": "false",
      tabindex: "-1",
      text: tab.label
    });
    btn.addEventListener("click", () => selectTab(tab.id));
    btn.addEventListener("keydown", (e) => onTabKey(e, tab.id));
    ui.tabButtons[tab.id] = btn;
    ui.tabList.appendChild(btn);

    const panel = h("div", {
      class: "ed-panel",
      role: "tabpanel",
      id: `ed-panel-${tab.id}`,
      "aria-labelledby": `ed-tab-${tab.id}`,
      tabindex: "0"
    }, h("p", { class: "tool-hint", text: tab.note }));
    panel.hidden = true;
    ui.tabPanels[tab.id] = panel;
  });

  // ---- The "?" row ----
  ui.rightHelpLabel = h("span", { class: "ed-help-row-label", text: "Outline" });
  ui.rightHelp = h("button", {
    type: "button",
    class: "help-btn",
    id: "ed-right-help",
    "data-help": "outline",
    title: "How this tab works",
    "aria-label": "How the Outline tab works",
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
    text: "?"
  });
  const helpRow = h("div", { class: "ed-help-row" }, ui.rightHelpLabel, ui.rightHelp);

  const close = h("button", { type: "button", class: "ed-drawer-close", "aria-label": "Close the right sidebar", text: "\u2715 Close" });
  close.addEventListener("click", () => setRightOpen(false));

  ui.right = h("aside", { class: "ed-right", id: "ed-right", "aria-label": "Right sidebar", "data-open": "false" },
    close,
    ui.tabList,
    helpRow,
    h("div", { class: "ed-panels" }, TABS.map(tab => ui.tabPanels[tab.id]))
  );

  ui.rightHandle = h("button", {
    type: "button",
    class: "ed-handle ed-handle-right",
    id: "ed-right-handle",
    "aria-controls": "ed-right",
    "aria-expanded": "false",
    "aria-label": "Show the right sidebar",
    title: "Right sidebar"
  }, h("span", { class: "ed-handle-icon", "aria-hidden": "true", text: "\u2039" }));
  ui.rightHandle.addEventListener("click", () => setRightOpen(!ed.rightOpen));

  return { splitter: ui.splitter, panel: ui.right, handle: ui.rightHandle };
}

///////////////////////////////////////////////////////////////////////////
//  Function: buildDom
//  Inputs: root (the #ed-root element)
//  Outputs: Builds the whole screen into root, once
///////////////////////////////////////////////////////////////////////////
function buildDom(root) {
  ui = {};
  root.textContent = "";

  const topBar = buildTopBar();
  const toolbar = buildToolbar();
  const notice = buildNotice();
  const left = buildLeftSidebar();
  const right = buildRightSidebar();

  // ---- The typing area ----
  ui.editorEl = h("div", { class: "ed-editor", id: "ed-editor", "aria-label": "Essay" });
  ui.tabHost = h("div", { class: "ed-tab-host", id: "ed-tab-host" });
  ui.tabHost.hidden = true;
  ui.sheet = h("div", { class: "ed-sheet", id: "ed-sheet" }, ui.editorEl, ui.tabHost);
  ui.pageNote = h("p", { class: "ed-page-note", id: "ed-page-note" });
  ui.pageNote.hidden = true;
  ui.scroll = h("div", { class: "ed-scroll ed-pageless", id: "ed-scroll" }, ui.sheet, ui.pageNote);
  ui.center = h("main", { class: "ed-center" }, ui.scroll);

  ui.backdrop = h("div", { class: "ed-backdrop", id: "ed-backdrop", "aria-hidden": "true" });
  ui.backdrop.addEventListener("click", () => { setLeftOpen(false); setRightOpen(false); });

  ui.body = h("div", { class: "ed-body", id: "ed-body" },
    left.rail, left.panel, ui.center, right.splitter, right.panel, right.handle, ui.backdrop
  );

  ui.root = root;
  root.classList.add("ed-root");
  root.append(topBar, toolbar, notice, ui.body);

  // ---- The editing behavior ----
  ed.rich = createRichText(ui.editorEl, {
    placeholder: "Start writing here\u2026",
    onChange: onEditorChange,
    onSelectionChange: onEditorSelection
  });

  ed.pageView = createPageView({
    scroll: ui.scroll,
    note: ui.pageNote,
    onChange: syncModeButtons
  });
  syncModeButtons();

  ed.tabEditors = createTabEditors({
    container: ui.tabHost,
    onChange: onEditorChange,
    onSelection: onEditorSelection
  });
  ed.outline = createOutlineTab({ panel: ui.tabPanels.outline, host: outlineHost });
  ed.leftSidebar = createLeftSidebar({ container: ui.leftContent, host: leftHost });

  // Phase 7: the Material tab and the Citations tab (quote finder). Each
  // takes over its panel, replacing the "built in a later phase" note.
  ui.tabPanels.material.textContent = "";
  ed.material = createMaterialTab({ panel: ui.tabPanels.material, host: materialHost });
  ed.citations = createCitationsTab({ panel: ui.tabPanels.citations, host: citationsHost });

  // Phase 9: the Format tab
  ed.formatTab = createFormatTab({ panel: ui.tabPanels.format, host: formatHost });

  // Phase 11: Word and PDF export
  ed.exportMenu = createExportMenu({
    button: ui.export,
    getDocument: () => (ed.docId
      ? { html: ed.rich.getHtml(), styleId: ed.format.styleId, title: ed.title, stage: ed.stage }
      : null)
  });

  // Phase 10: argument analysis, and the highlight it draws over the essay
  ed.highlighter = createHighlighter({
    sheet: ui.sheet,
    scroll: ui.scroll,
    getEssay: () => splitEssay(ui.editorEl),
    onLost: () => { if (ed.analysis) ed.analysis.markTextChanged(); }
  });
  ed.analysis = createArgumentAnalysis({ host: analysisHost });
  ui.editorEl.addEventListener("pointerdown", () => { if (ed.highlighter) ed.highlighter.clear(); });

  selectTab("outline");
  ed.built = true;
  ed.outline.render();
  ed.leftSidebar.render();
}

///////////////////////////////////////////////////////////////////////////
// Toolbar, word count, and the editor's events
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: syncModeButtons
//  Inputs: None
//  Outputs: Marks the pressed one of the Pageless / Page buttons
///////////////////////////////////////////////////////////////////////////
function syncModeButtons() {
  const page = ed.pageView.getMode() === "page";
  ui.modePage.setAttribute("aria-pressed", String(page));
  ui.modePageless.setAttribute("aria-pressed", String(!page));
  ui.modePage.classList.toggle("view-toggle-active", page);
  ui.modePageless.classList.toggle("view-toggle-active", !page);
}

///////////////////////////////////////////////////////////////////////////
//  Function: applyFormat
//  Inputs: command ("bold", "italic", or "underline")
//  Outputs: Applies the format to the selection in the editor. The editor
//    is given focus first if the selection isn't in it.
///////////////////////////////////////////////////////////////////////////
function currentRich() {
  if (ed.stage === "tabs" && ed.tabEditors) {
    const tabRich = ed.tabEditors.getRich(ed.activeTabId);
    if (tabRich) return tabRich;
  }
  return ed.rich;
}

function applyFormat(command) {
  const rich = currentRich();
  if (!rich) return;
  if (!rich.hasFocus()) rich.focus();
  toggleFormat(command);
  updateToolbarState();
}

///////////////////////////////////////////////////////////////////////////
//  Function: updateToolbarState
//  Inputs: None
//  Outputs: Shows which formats are on at the caret or selection
///////////////////////////////////////////////////////////////////////////
function updateToolbarState() {
  const rich = currentRich();
  const inEditor = rich && rich.hasFocus();
  ui.tools.forEach(btn => {
    const on = inEditor && formatState(btn.getAttribute("data-cmd"));
    btn.setAttribute("aria-pressed", String(!!on));
    btn.classList.toggle("ed-tool-on", !!on);
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: updateWordCount
//  Inputs: None
//  Outputs: Shows the word count: the selection's when text is selected,
//    otherwise the whole essay's
///////////////////////////////////////////////////////////////////////////
function updateWordCount() {
  const rich = currentRich();
  if (!rich) return;
  const selected = rich.getSelectionText();
  const selectedCount = selected ? countWords(selected) : 0;

  ui.words.textContent = selectedCount > 0
    ? `${formatWords(selectedCount)} selected`
    : formatWords(countWords(rich.getText()));
}

function scheduleWordCount() {
  clearTimeout(ed.wordTimer);
  ed.wordTimer = setTimeout(() => { ed.wordTimer = null; updateWordCount(); }, 150);
}

function onEditorChange() {
  if (ed.autosave) ed.autosave.markDirty();
  if (ed.analysis) ed.analysis.essayChanged();
  scheduleWordCount();
  updateToolbarState();
  keepCaretVisible();
}

function onEditorSelection() {
  scheduleWordCount();
  updateToolbarState();
}

///////////////////////////////////////////////////////////////////////////
//  Function: keepCaretVisible
//  Inputs: None
//  Outputs: Scrolls the editor so the caret isn't hidden behind the
//    software keyboard or the edge of the pane. The visible bottom is the
//    visual viewport's, which shrinks when the keyboard opens.
///////////////////////////////////////////////////////////////////////////
function keepCaretVisible() {
  const rich = currentRich();
  if (!rich || !rich.hasFocus() || !ui.scroll) return;

  const selection = window.getSelection && window.getSelection();
  if (!selection || selection.rangeCount === 0) return;

  const range = selection.getRangeAt(0);
  let rect = range.getClientRects && range.getClientRects()[0];
  if (!rect || (rect.width === 0 && rect.height === 0)) {
    const node = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    rect = node && node.getBoundingClientRect ? node.getBoundingClientRect() : null;
  }
  if (!rect || (rect.top === 0 && rect.bottom === 0)) return;

  const pane = ui.scroll.getBoundingClientRect();
  const vv = window.visualViewport;
  const visibleBottom = vv ? Math.min(pane.bottom, vv.offsetTop + vv.height) : pane.bottom;
  const margin = 28;

  if (rect.bottom > visibleBottom - margin) ui.scroll.scrollTop += rect.bottom - (visibleBottom - margin);
  else if (rect.top < pane.top + margin) ui.scroll.scrollTop -= (pane.top + margin) - rect.top;
}

///////////////////////////////////////////////////////////////////////////
// Messages and the save status
///////////////////////////////////////////////////////////////////////////

let noticeSticky = false;

///////////////////////////////////////////////////////////////////////////
//  Function: showNotice
//  Inputs: text, { sticky } — a sticky message stays until dismissed or the
//    document changes; any other goes away when the next save succeeds
//  Outputs: Shows the message bar
///////////////////////////////////////////////////////////////////////////
function showNotice(text, { sticky = false } = {}) {
  ui.noticeText.textContent = text;
  ui.notice.hidden = false;
  noticeSticky = sticky;
}

function hideNotice() {
  ui.noticeText.textContent = "";
  ui.notice.hidden = true;
  noticeSticky = false;
}

///////////////////////////////////////////////////////////////////////////
//  Function: renderStatus
//  Inputs: { state, text, detail } from autosave.js
//  Outputs: Updates the status text and the Save button, and shows an
//    explanation for a problem
///////////////////////////////////////////////////////////////////////////
function renderStatus({ state: saveState, text, detail }) {
  ui.status.textContent = text;
  ui.status.setAttribute("data-state", saveState);
  ui.save.disabled = saveState === "saving";

  if (detail) showNotice(detail);
  else if (saveState === "saved" && !noticeSticky) hideNotice();
}

///////////////////////////////////////////////////////////////////////////
// Layout: drawers, tabs, and the splitter
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: applyLayout
//  Inputs: None
//  Outputs: Reflects the layout state in the page: which sidebars are open,
//    the handles' labels, and whether the backdrop shows. On a wide screen
//    the right sidebar is always open; on a narrow one at most one drawer is.
///////////////////////////////////////////////////////////////////////////
function applyLayout() {
  const wide = isWide();
  if (!wide && ed.leftOpen && ed.rightOpen) ed.rightOpen = false;

  const rightShown = wide || ed.rightOpen;

  ui.root.classList.toggle("ed-wide", wide);
  ui.left.setAttribute("data-open", String(ed.leftOpen));
  ui.left.setAttribute("aria-hidden", String(!ed.leftOpen));
  ui.right.setAttribute("data-open", String(rightShown));
  ui.right.setAttribute("aria-hidden", String(!rightShown));

  ui.leftHandle.setAttribute("aria-expanded", String(ed.leftOpen));
  ui.leftHandle.setAttribute("aria-label", ed.leftOpen ? "Hide the left sidebar" : "Show the left sidebar");
  ui.rightHandle.setAttribute("aria-expanded", String(rightShown));
  ui.rightHandle.setAttribute("aria-label", rightShown ? "Hide the right sidebar" : "Show the right sidebar");

  const drawerOpen = !wide && (ed.leftOpen || ed.rightOpen);
  ui.backdrop.classList.toggle("ed-backdrop-on", drawerOpen);
  ui.body.classList.toggle("ed-drawer-open", drawerOpen);
}

///////////////////////////////////////////////////////////////////////////
//  Function: setLeftOpen
//  Inputs: open (boolean)
//  Outputs: Opens or closes the left sidebar. On a narrow screen opening it
//    closes the right drawer, and focus moves into it (and back to its
//    handle when it closes).
///////////////////////////////////////////////////////////////////////////
function setLeftOpen(open) {
  const wasOpen = ed.leftOpen;
  ed.leftOpen = !!open;
  if (ed.leftOpen && !isWide()) ed.rightOpen = false;
  applyLayout();

  if (!isWide() && ed.leftOpen && !wasOpen) ui.left.querySelector(".ed-drawer-close").focus();
  else if (!isWide() && !ed.leftOpen && wasOpen) ui.leftHandle.focus();
}

///////////////////////////////////////////////////////////////////////////
//  Function: setRightOpen
//  Inputs: open (boolean)
//  Outputs: Opens or closes the right drawer on a narrow screen (on a wide
//    one the sidebar is always showing, so this does nothing)
///////////////////////////////////////////////////////////////////////////
function setRightOpen(open) {
  if (isWide()) return;

  const wasOpen = ed.rightOpen;
  ed.rightOpen = !!open;
  if (ed.rightOpen) ed.leftOpen = false;
  applyLayout();

  if (ed.rightOpen && !wasOpen) ui.right.querySelector(".ed-drawer-close").focus();
  else if (!ed.rightOpen && wasOpen) ui.rightHandle.focus();
}

///////////////////////////////////////////////////////////////////////////
//  Function: selectTab
//  Inputs: tabId, { focus } — move keyboard focus to the tab button
//  Outputs: Shows that tab's panel, and points the "?" button at that tab's
//    tutorial
///////////////////////////////////////////////////////////////////////////
function selectTab(tabId, { focus = false } = {}) {
  const tab = TABS.find(t => t.id === tabId);
  if (!tab) return;

  ed.activeTab = tabId;
  TABS.forEach(t => {
    const active = t.id === tabId;
    ui.tabButtons[t.id].setAttribute("aria-selected", String(active));
    ui.tabButtons[t.id].setAttribute("tabindex", active ? "0" : "-1");
    ui.tabButtons[t.id].classList.toggle("ed-tab-active", active);
    ui.tabPanels[t.id].hidden = !active;
  });

  ui.rightHelp.setAttribute("data-help", tab.help);
  ui.rightHelp.setAttribute("aria-label", `How the ${tab.label} tab works`);
  ui.rightHelpLabel.textContent = tab.label;

  if (focus) ui.tabButtons[tabId].focus();
}

///////////////////////////////////////////////////////////////////////////
//  Function: onTabKey
//  Inputs: e (a keydown), tabId
//  Outputs: Left and Right arrows (and Home and End) move between tabs
///////////////////////////////////////////////////////////////////////////
function onTabKey(e, tabId) {
  const index = TABS.findIndex(t => t.id === tabId);
  let next = null;

  if (e.key === "ArrowRight") next = (index + 1) % TABS.length;
  else if (e.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = TABS.length - 1;

  if (next !== null) {
    e.preventDefault();
    selectTab(TABS[next].id, { focus: true });
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: maxRightWidth
//  Inputs: None
//  Outputs: The widest the right sidebar may be: 60% of the working area
///////////////////////////////////////////////////////////////////////////
function maxRightWidth() {
  const total = (ui.body && ui.body.clientWidth) || window.innerWidth || 1200;
  return Math.max(RIGHT_MIN, Math.floor(total * RIGHT_MAX_FRACTION));
}

///////////////////////////////////////////////////////////////////////////
//  Function: setRightWidth
//  Inputs: width (px), { save } — remember it on this device
//  Outputs: Applies the width, kept between 280 px and 60% of the screen
///////////////////////////////////////////////////////////////////////////
function setRightWidth(width, { save = false } = {}) {
  const max = maxRightWidth();
  const clamped = Math.round(Math.min(max, Math.max(RIGHT_MIN, Number(width) || RIGHT_DEFAULT)));

  ed.rightWidth = clamped;
  ui.body.style.setProperty("--ed-right-w", `${clamped}px`);
  ui.splitter.setAttribute("aria-valuenow", String(clamped));
  ui.splitter.setAttribute("aria-valuemax", String(max));

  if (save) {
    try { localStorage.setItem(RIGHT_WIDTH_KEY, String(clamped)); } catch { /* not remembered, but works */ }
  }
  if (ed.pageView) ed.pageView.refresh();
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadRightWidth
//  Inputs: None
//  Outputs: The width remembered on this device, or the default
///////////////////////////////////////////////////////////////////////////
function loadRightWidth() {
  try {
    const saved = Number(localStorage.getItem(RIGHT_WIDTH_KEY));
    if (Number.isFinite(saved) && saved >= RIGHT_MIN && saved <= 10000) return saved;
  } catch {
    // blocked storage: use the default
  }
  return RIGHT_DEFAULT;
}

///////////////////////////////////////////////////////////////////////////
//  Function: wireSplitter
//  Inputs: splitter (the element)
//  Outputs: Makes it draggable with pointer events (mouse, pen, or finger),
//    adjustable with the arrow keys, and reset by a double-click or a
//    double-tap. The element has touch-action: none in the CSS, so a finger
//    drag moves it instead of scrolling the page.
///////////////////////////////////////////////////////////////////////////
function wireSplitter(splitter) {
  let drag = null;          // { startX, startWidth, pointerId }
  let lastTap = { time: 0, x: 0, y: 0 };

  splitter.addEventListener("pointerdown", (e) => {
    if (!isWide() || (e.button !== undefined && e.button > 0)) return;
    e.preventDefault();
    drag = { startX: e.clientX, startY: e.clientY, startWidth: ed.rightWidth, pointerId: e.pointerId, moved: false };
    try { splitter.setPointerCapture(e.pointerId); } catch { /* not supported everywhere */ }
    ui.body.classList.add("ed-dragging");
  });

  splitter.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 5) drag.moved = true;
    setRightWidth(drag.startWidth - dx);
  });

  const finish = (e) => {
    if (!drag) return;
    const wasTap = !drag.moved;
    try { splitter.releasePointerCapture(drag.pointerId); } catch { /* already released */ }
    drag = null;
    ui.body.classList.remove("ed-dragging");
    setRightWidth(ed.rightWidth, { save: true });

    // Two quick taps in the same place reset the width. (A double-click is
    // handled below; touch screens don't reliably send one.)
    if (e.type === "pointerup" && wasTap && e.pointerType === "touch") {
      const now = Date.now();
      if (now - lastTap.time < DOUBLE_TAP_MS && Math.abs(e.clientX - lastTap.x) < 24 && Math.abs(e.clientY - lastTap.y) < 24) {
        setRightWidth(RIGHT_DEFAULT, { save: true });
        lastTap = { time: 0, x: 0, y: 0 };
      } else {
        lastTap = { time: now, x: e.clientX, y: e.clientY };
      }
    }
  };
  splitter.addEventListener("pointerup", finish);
  splitter.addEventListener("pointercancel", finish);

  splitter.addEventListener("dblclick", () => {
    if (isWide()) setRightWidth(RIGHT_DEFAULT, { save: true });
  });

  splitter.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    let next = null;

    // The sidebar is on the right, so Left makes it wider.
    if (e.key === "ArrowLeft") next = ed.rightWidth + step;
    else if (e.key === "ArrowRight") next = ed.rightWidth - step;
    else if (e.key === "Home") next = RIGHT_MIN;
    else if (e.key === "End") next = maxRightWidth();
    else if (e.key === "Enter") next = RIGHT_DEFAULT;

    if (next !== null) {
      e.preventDefault();
      setRightWidth(next, { save: true });
    }
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: onViewportChange
//  Inputs: None
//  Outputs: Follows the screen size and the visual viewport. The screen's
//    height is set from the visual viewport so the software keyboard
//    doesn't cover the caret, and the splitter's range is re-checked.
//    Switching between wide and narrow closes any open drawer.
///////////////////////////////////////////////////////////////////////////
function onViewportChange() {
  if (!ed.built) return;

  const wide = isWide();
  if (ed.wasWide !== null && ed.wasWide !== wide && !wide) {
    ed.rightOpen = false;
    ed.leftOpen = false;
  }
  ed.wasWide = wide;

  const vv = window.visualViewport;
  const screen = document.getElementById("editor-screen");
  if (screen && vv) screen.style.setProperty("--ed-vh", `${Math.round(vv.height)}px`);

  setRightWidth(ed.rightWidth);
  applyLayout();
  keepCaretVisible();
}

///////////////////////////////////////////////////////////////////////////
// The document: opening, title, leaving
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: commitTitle
//  Inputs: None
//  Outputs: Saves the title if it changed. An empty title is put back as it
//    was. The title is saved on its own (it can't conflict with the essay).
///////////////////////////////////////////////////////////////////////////
async function commitTitle() {
  if (!ed.docId) return;

  const docId = ed.docId;
  const next = ui.title.value.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS);

  if (next === "" || next === ed.title) {
    ui.title.value = ed.title;
    return;
  }

  const previous = ed.title;
  ed.title = next;
  ui.title.value = next;

  try {
    await renameDocumentRecord(docId, next);
  } catch (err) {
    console.error("EDITOR: couldn't rename the document:", err);
    if (ed.docId !== docId) return;
    ed.title = previous;
    ui.title.value = previous;
    showNotice("Couldn't rename the document. Try again in a moment.");
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: askChoice
//  Inputs: { title, text, actions: [{ label, className, value, autofocus }],
//    dismissValue }
//  Outputs: Promise of the chosen action's value, or dismissValue if the
//    dialog is closed with Escape or a click outside
///////////////////////////////////////////////////////////////////////////
function askChoice({ title, paragraphs, actions, dismissValue }) {
  return new Promise(resolve => {
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const content = h("div", {}, paragraphs.map(text => h("p", { class: "modal-text", text })));

    openModal(
      title,
      content,
      actions.map(a => ({
        label: a.label,
        className: a.className,
        autofocus: a.autofocus,
        onClick: () => { settle(a.value); closeModal(); }
      })),
      () => settle(dismissValue)
    );
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: askConflict
//  Inputs: None
//  Outputs: Promise of "mine", "theirs", "copy", or null (dismissed): what
//    to do when the document was changed on another device
///////////////////////////////////////////////////////////////////////////
function askConflict() {
  return askChoice({
    title: "This document changed somewhere else",
    paragraphs: [
      "A newer version of this document was saved from another device or browser tab, so saving this one now would replace it.",
      "Keep mine replaces the other version with what is on this screen. Load the other version replaces this screen with it, and your changes here are lost. Save mine as a copy keeps both: your version is saved as a new document, and the other version loads here."
    ],
    actions: [
      { label: "Cancel", className: "btn-secondary", value: null, autofocus: true },
      { label: "Load the other version", className: "btn-secondary", value: "theirs" },
      { label: "Save mine as a copy", className: "btn-secondary", value: "copy" },
      { label: "Keep mine", className: "btn-primary", value: "mine" }
    ],
    dismissValue: null
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: askLeave
//  Inputs: None
//  Outputs: Promise of "save", "leave", or "cancel"
///////////////////////////////////////////////////////////////////////////
function askLeave() {
  return askChoice({
    title: "Have you saved your work?",
    paragraphs: ["You have changes that haven't been saved yet."],
    actions: [
      { label: "Cancel", className: "btn-secondary", value: "cancel", autofocus: true },
      { label: "Leave without saving", className: "btn-danger", value: "leave" },
      { label: "Save and leave", className: "btn-primary", value: "save" }
    ],
    dismissValue: "cancel"
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: askRestore
//  Inputs: backup (from readBackup)
//  Outputs: Promise of "restore" or "discard". The dialog can't be
//    dismissed without choosing, because either answer decides what happens
//    to unsaved work: if it is closed, it opens again.
///////////////////////////////////////////////////////////////////////////
function askRestore(backup) {
  const when = new Date(backup.savedAt);
  const stamp = isNaN(when.getTime()) ? "an earlier session" : when.toLocaleString();

  return new Promise(resolve => {
    let settled = false;

    const show = () => {
      openModal(
        "Restore unsaved changes?",
        h("div", {}, h("p", {
          class: "modal-text",
          text: `This document has changes from ${stamp} that were never saved to your account, for example because the tab closed or the connection dropped. Do you want them back?`
        })),
        [
          { label: "Discard them", className: "btn-secondary", onClick: () => { settled = true; resolve("discard"); closeModal(); } },
          { label: "Restore them", className: "btn-primary", autofocus: true, onClick: () => { settled = true; resolve("restore"); closeModal(); } }
        ],
        () => { if (!settled) setTimeout(show, 0); }
      );
    };
    show();
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: endSession
//  Inputs: None
//  Outputs: Stops saving and forgets the open document. Doesn't remove the
//    local backup.
///////////////////////////////////////////////////////////////////////////
function endSession() {
  ed.openToken++;
  clearTimeout(ed.wordTimer);
  if (ed.autosave) ed.autosave.dispose();
  ed.autosave = null;
  ed.docId = null;
  ed.title = "";
  ed.revision = 0;

  clearTimeout(ed.leftRefreshTimer);
  ed.stage = "drafting";
  ed.template = null;
  ed.outlineAnswers = {};
  ed.tabs = [];
  ed.activeTabId = null;
  ed.transitioning = false;
  ed.format = normalizeFormat(null);
  ed.formatted = false;
  ed.lastFormattedHtml = null;

  if (ed.built) {
    ed.exportMenu.reset();
    ed.formatTab.reset();
    ed.analysis.reset();
    ed.analysisToken = null;
    ed.tabEditors.clear();
    ed.leftSidebar.reset();
    ed.material.close();
    ed.citations.reset();
    ed.rich.setEditable(true);
    ed.rich.setHtml("");
    applyStageUi();
    ui.title.value = "";
    ui.words.textContent = formatWords(0);
    hideNotice();
    ui.status.textContent = "Saved";
    ui.status.setAttribute("data-state", "saved");
    ed.leftOpen = false;
    ed.rightOpen = false;
    applyLayout();
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: leave
//  Inputs: None
//  Outputs: Closes the editor and asks for the Home screen's Documents list
///////////////////////////////////////////////////////////////////////////
function leave() {
  endSession();
  setState({ currentDocId: null });
  emit(EVENTS.HOME_REQUESTED, { view: "documents" });
}

///////////////////////////////////////////////////////////////////////////
//  Function: requestLeave
//  Inputs: None
//  Outputs: The Home button. With nothing unsaved it just leaves; otherwise
//    it asks first: Save and leave, Leave without saving, or Cancel.
///////////////////////////////////////////////////////////////////////////
async function requestLeave() {
  const autosave = ed.autosave;
  if (!autosave) {
    leave();
    return;
  }

  await autosave.whenIdle();
  if (ed.autosave !== autosave) return;

  // An unfinished title edit counts too.
  if (document.activeElement === ui.title) await commitTitle();

  if (!autosave.isDirty()) {
    leave();
    return;
  }

  const choice = await askLeave();
  if (ed.autosave !== autosave) return;

  if (choice === "save") {
    const saved = await autosave.saveNow({ reason: "leave" });
    if (saved && ed.autosave === autosave) leave();
    // If it couldn't be saved, stay: the status and message say why.
  } else if (choice === "leave") {
    autosave.discardBackup();
    leave();
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: loadContent
//  Inputs: record (the document from Firestore)
//  Outputs: Puts the record's title and essay into the screen
///////////////////////////////////////////////////////////////////////////
function loadContent(record) {
  ed.title = typeof record.title === "string" && record.title.trim() ? record.title : "Untitled document";
  ed.revision = Number.isInteger(record.revision) ? record.revision : 0;
  ui.title.value = ed.title;

  // Stage, template, outline answers, and tabs (Phase 6). Everything read
  // from storage is checked, so a damaged record can't break the screen.
  const template = record.template ? normalizeLoadedTemplate(record.template) : null;
  ed.template = template && template.sections.length ? template : null;
  ed.outlineAnswers = normalizeAnswers(record.outlineAnswers);
  ed.format = normalizeFormat(record.format);
  ed.lastFormattedHtml = null;

  // A different document: the analysis panel starts clean.
  if (ed.analysisToken !== ed.openToken) {
    if (ed.analysis) ed.analysis.reset();
    ed.analysisToken = ed.openToken;
  }

  let stage = normalizeStage(record.stage);
  const tabs = stage === "tabs" ? normalizeTabs(record.tabs) : [];
  if (stage === "tabs" && tabs.length === 0) stage = "drafting";
  ed.stage = stage;
  ed.tabs = tabs;
  ed.activeTabId = tabs.length ? tabs[0].id : null;

  ed.tabEditors.clear();
  ed.leftSidebar.reset();
  ed.rich.setHtml(typeof record.mainHtml === "string" ? record.mainHtml : "");
  applyStageUi();
}

///////////////////////////////////////////////////////////////////////////
//  Function: startAutosave
//  Inputs: uid, docId
//  Outputs: Creates the autosave for this document, wired to this screen
///////////////////////////////////////////////////////////////////////////
function startAutosave(uid, docId) {
  ed.autosave = createAutosave({
    docId,
    collect: () => ({
      mainHtml: ed.rich.getHtml(),
      stage: ed.stage,
      template: ed.template,
      outlineAnswers: ed.outlineAnswers,
      tabs: collectTabs(),
      format: ed.format
    }),
    getRevision: () => ed.revision,
    setRevision: (n) => { ed.revision = n; },
    save: (id, expected, data) => saveDocumentWithRevision(id, expected, data),
    resolveConflict: askConflict,

    // "Load the other version"
    applyTheirs: async () => {
      const fresh = await getDocumentRecord(docId);
      if (!fresh) throw new Error("The document is gone.");
      loadContent(fresh);
    },

    // "Save mine as a copy"
    saveCopy: async (data) => {
      const copyTitle = `Copy of ${ed.title}`.slice(0, MAX_TITLE_CHARS);
      await createDocumentRecord(uid, { ...data, title: copyTitle });
      showNotice(`Your version was saved as \u201C${copyTitle}\u201D. You'll find it on the Home screen.`, { sticky: true });
    },

    onStatus: renderStatus,
    onSizeWarning: () => showNotice("This document is getting large. Consider moving some of it into another document, because there is a size limit.", { sticky: true }),
    onGone: () => {},
    backupKey: backupKeyFor(uid, docId)
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: openDocument
//  Inputs: record (from Home; only its id is trusted)
//  Outputs: Reads the document again, offers to restore a newer local
//    backup, shows the editor, and starts autosave. A document that can't
//    be read or is gone sends the student Home with a message.
///////////////////////////////////////////////////////////////////////////
async function openDocument(record) {
  if (!record || typeof record.id !== "string") return;

  const token = ++ed.openToken;
  const user = state.currentUser;
  if (!user) return;

  if (ed.autosave) { ed.autosave.dispose(); ed.autosave = null; }

  let fresh;
  try {
    fresh = await getDocumentRecord(record.id);
  } catch (err) {
    console.error("EDITOR: couldn't read the document:", err);
    if (token !== ed.openToken) return;
    alert("Couldn't open that document. Try again in a moment.");
    leave();
    return;
  }
  if (token !== ed.openToken || state.currentUser !== user) return;

  if (!fresh) {
    alert("That document couldn't be found. It may have been deleted.");
    leave();
    return;
  }

  // ---- A newer local backup? ----
  const backupKey = backupKeyFor(user.uid, record.id);
  const backup = readBackup(localStorage, backupKey);
  let restore = false;

  if (backup) {
    if (backupIsNewer(backup, fresh)) {
      const choice = await askRestore(backup);
      if (token !== ed.openToken) return;
      restore = choice === "restore";
      if (!restore) { try { localStorage.removeItem(backupKey); } catch { /* fine */ } }
    } else {
      try { localStorage.removeItem(backupKey); } catch { /* fine */ }
    }
  }

  // ---- Show it ----
  ed.docId = record.id;
  loadContent(restore ? { ...fresh, ...backup.data } : fresh);
  hideNotice();
  startAutosave(user.uid, record.id);
  renderStatus({ state: "saved", text: "Saved", detail: "" }); // clear anything left from the last document
  if (restore) ed.autosave.markDirty();

  ed.leftOpen = ed.stage === "tabs" && isWide();
  ed.rightOpen = false;
  selectTab("outline");
  setState({ currentDocId: record.id });
  showScreen("editor");
  onViewportChange();
  ed.material.open(record.id); // loads the document's sources and indexes any that need it

  if (!isTouchDevice()) ed.rich.focus();
}

///////////////////////////////////////////////////////////////////////////
// Stages: tabs, the outline, and revision (Phase 6)
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: collectTabs
//  Inputs: None
//  Outputs: The tabs with their live text read from each tab's editor ([]
//    outside the tabs stage)
///////////////////////////////////////////////////////////////////////////
function collectTabs() {
  if (ed.stage !== "tabs" || !ed.tabEditors) return [];
  return ed.tabs.map(t => ({
    id: t.id,
    sectionId: t.sectionId,
    title: t.title,
    order: t.order,
    html: ed.tabEditors.getHtml(t.id)
  }));
}

///////////////////////////////////////////////////////////////////////////
//  Function: applyStageUi
//  Inputs: None
//  Outputs: Shows the right typing area for the stage (the main editor, or
//    the active tab's editor) and redraws the Outline tab and the left
//    sidebar
///////////////////////////////////////////////////////////////////////////
function applyStageUi() {
  const tabsStage = ed.stage === "tabs";
  ui.editorEl.hidden = tabsStage;
  ui.tabHost.hidden = !tabsStage;

  if (tabsStage) {
    ed.tabEditors.sync(ed.tabs);
    ed.tabEditors.show(ed.activeTabId);
  } else {
    ed.tabEditors.clear();
  }

  ed.outline.render();
  ed.leftSidebar.render();
  refreshFormatView();
  ed.formatTab.render();
  updateWordCount();
  updateToolbarState();
}

///////////////////////////////////////////////////////////////////////////
//  Function: setEditing
//  Inputs: on (boolean)
//  Outputs: Turns typing on or off in every editor. Off while a stage change
//    runs, so nothing can be typed between reading the text and saving it.
///////////////////////////////////////////////////////////////////////////
function setEditing(on) {
  ed.transitioning = !on;
  ed.rich.setEditable(on);
  ed.tabEditors.setEditable(on);
  ui.save.disabled = !on;
}

///////////////////////////////////////////////////////////////////////////
//  Function: stageProblem
//  Inputs: err (from commitStageChange)
//  Outputs: Shows why a stage change didn't happen. Nothing was changed.
///////////////////////////////////////////////////////////////////////////
function stageProblem(err) {
  const code = err && err.code;
  console.error("EDITOR: stage change failed:", code || (err && err.name));

  if (code === "revision-conflict") {
    showNotice("This document was changed on another device or browser tab, so nothing was changed here. Save your work, reopen the document, and try again.", { sticky: true });
  } else if (code === "not-found") {
    showNotice("This document no longer exists, so it can't be changed.", { sticky: true });
  } else {
    showNotice("Couldn't reach the server, so nothing was changed. Check your connection and try again.", { sticky: true });
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: scheduleLeftRefresh
//  Inputs: None
//  Outputs: Redraws the left sidebar's "Points to cover" shortly after the
//    student stops typing in the Outline tab
///////////////////////////////////////////////////////////////////////////
function scheduleLeftRefresh() {
  clearTimeout(ed.leftRefreshTimer);
  ed.leftRefreshTimer = setTimeout(() => {
    ed.leftRefreshTimer = null;
    if (ed.leftSidebar) ed.leftSidebar.refreshPoints();
  }, 300);
}

///////////////////////////////////////////////////////////////////////////
//  Function: selectDocTab
//  Inputs: tabId
//  Outputs: Makes that tab the one being typed in. The document is saved
//    first, as Architecture 7.3 asks for on a tab switch.
///////////////////////////////////////////////////////////////////////////
function selectDocTab(tabId) {
  if (ed.stage !== "tabs" || !ed.tabs.some(t => t.id === tabId)) return;
  ed.activeTabId = tabId;
  ed.tabEditors.show(tabId);
  updateWordCount();
  updateToolbarState();
  if (ed.autosave) ed.autosave.flush();
  if (isWide() && !isTouchDevice()) {
    const rich = ed.tabEditors.getRich(tabId);
    if (rich) rich.focus();
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: importTemplate
//  Inputs: templateId
//  Outputs: Promise of { ok, message }. Copies a snapshot of the template
//    into this document (so later edits to the template can't disturb it).
//    A DBQ template's packet pages are copied into the document's sources.
///////////////////////////////////////////////////////////////////////////
async function importTemplate(templateId) {
  const docId = ed.docId;
  const token = ed.openToken;
  const fail = (message) => ({ ok: false, message });

  let record;
  try {
    record = await getTemplateRecord(templateId);
  } catch (err) {
    console.error("EDITOR: couldn't read the template:", err);
    return fail("Couldn't read that template. Try again in a moment.");
  }
  if (token !== ed.openToken) return fail("");
  if (!record) return fail("That template couldn't be found. It may have been deleted.");

  const template = normalizeLoadedTemplate(record);
  if (!template.sections.length) return fail("That template has no sections to use.");

  if (record.hasPacket === true) {
    try {
      await copyAllSources("template", templateId, "document", docId, { fromTemplate: true });
    } catch (err) {
      console.error("EDITOR: couldn't copy the packet:", err);
      return fail("Couldn't copy the template's document packet. Try again in a moment.");
    }
    if (token !== ed.openToken) return fail("");
  }

  ed.template = { ...template, sourceTemplateId: templateId };
  ed.outlineAnswers = {};
  if (record.hasPacket === true) ed.material.reload(); // the packet's pages are now in Material, and get indexed
  ed.autosave.markDirty();
  ed.outline.render();
  ed.leftSidebar.render();
  ed.autosave.flush();
  return { ok: true, message: "" };
}

///////////////////////////////////////////////////////////////////////////
//  Function: removeTemplate
//  Inputs: None
//  Outputs: Promise of { ok, message }. Removes the document's template and
//    outline answers, and any packet sources that came from the template.
///////////////////////////////////////////////////////////////////////////
async function removeTemplate() {
  const docId = ed.docId;
  const token = ed.openToken;

  try {
    const sources = await listSavedSources("document", docId);
    for (const source of sources) {
      if (source.fromTemplate === true) await removeSource("document", docId, source.id);
    }
  } catch (err) {
    console.error("EDITOR: couldn't remove the template's packet:", err);
    return { ok: false, message: "Couldn't remove the template's document packet. Try again in a moment." };
  }
  if (token !== ed.openToken) return { ok: false, message: "" };

  ed.template = null;
  ed.outlineAnswers = {};
  ed.material.reload(); // any packet sources that came with the template are gone
  ed.autosave.markDirty();
  ed.outline.render();
  ed.leftSidebar.render();
  ed.autosave.flush();
  return { ok: true, message: "" };
}

///////////////////////////////////////////////////////////////////////////
//  Function: setAnswer
//  Inputs: sectionId, fieldId, text
//  Outputs: Records an outline answer and marks the document unsaved.
//    Empty answers aren't stored.
///////////////////////////////////////////////////////////////////////////
function setAnswer(sectionId, fieldId, text) {
  const mine = ed.outlineAnswers[sectionId] || {};
  if (text === "") delete mine[fieldId];
  else mine[fieldId] = text;

  if (Object.keys(mine).length) ed.outlineAnswers[sectionId] = mine;
  else delete ed.outlineAnswers[sectionId];

  if (ed.autosave) ed.autosave.markDirty();
  scheduleLeftRefresh();
}

///////////////////////////////////////////////////////////////////////////
//  Function: applyToDocument
//  Inputs: None
//  Outputs: Promise. Moves the document from "drafting" to "tabs": one tab
//    per template section, with any text already in the editor in a Draft
//    tab first. Warns (and then proceeds) if some sections are empty.
///////////////////////////////////////////////////////////////////////////
async function applyToDocument() {
  if (ed.stage !== "drafting" || !ed.template || ed.transitioning) return;
  const token = ed.openToken;

  const empty = emptySections(ed.template, ed.outlineAnswers);
  if (empty.length) {
    const many = empty.length === 1 ? "One section has" : `${empty.length} sections have`;
    const go = await confirmDialog({
      title: "Some sections are empty",
      message: `${many} no outline answers yet. You can still apply the outline now and fill them in later from the Outline tab.`,
      confirmLabel: "Apply anyway"
    });
    if (!go || token !== ed.openToken) return;
  }

  const tabs = buildTabs(ed.template, ed.rich.getHtml());
  ed.tabs = tabs;
  ed.activeTabId = tabs.find(t => t.sectionId !== DRAFT_ID) ? tabs.find(t => t.sectionId !== DRAFT_ID).id : tabs[0].id;
  ed.stage = "tabs";
  ed.rich.setHtml(""); // any text now lives in the Draft tab

  ed.leftSidebar.reset();
  applyStageUi();
  ed.autosave.markDirty();
  setLeftOpen(true);
  ed.autosave.flush();
}

///////////////////////////////////////////////////////////////////////////
//  Function: askDraftPlacement
//  Inputs: None
//  Outputs: Promise of "start", "end", "omit", or null (cancelled)
///////////////////////////////////////////////////////////////////////////
function askDraftPlacement() {
  return askChoice({
    title: "Where should your Draft text go?",
    paragraphs: [
      "The Draft tab has text in it. Choose where it goes in the combined essay.",
      "If you leave it out, it isn't lost: it stays in the saved copy, and Return to tabs brings it back."
    ],
    actions: [
      { label: "Cancel", className: "btn-secondary", value: null, autofocus: true },
      { label: "Leave it out", className: "btn-secondary", value: "omit" },
      { label: "At the end", className: "btn-secondary", value: "end" },
      { label: "At the start", className: "btn-primary", value: "start" }
    ],
    dismissValue: null
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: progressToRevision
//  Inputs: None
//  Outputs: Promise. Moves the document from "tabs" to "revision"
//    (Architecture 7.7):
//    1. save what is there; 2. ask where the Draft text goes (only if the
//    Draft tab has text); 3. merge the tabs in order, skipping empty ones;
//    4. check the merged text is exactly the tabs' text; 5. in ONE
//    transaction write a before-revision snapshot, set mainHtml, clear tabs
//    and set the stage; 6. only then drop the tab editors. If any step
//    fails, nothing has changed and the tabs are still there.
///////////////////////////////////////////////////////////////////////////
async function progressToRevision() {
  if (ed.stage !== "tabs" || ed.transitioning || !ed.autosave) return;
  const token = ed.openToken;

  const saved = await ed.autosave.flush();
  if (token !== ed.openToken) return;
  if (!saved) {
    showNotice("Your tabs couldn't be saved yet, so they weren't combined. Try again once the status says Saved.", { sticky: true });
    return;
  }

  const tabsNow = collectTabs();
  const draft = tabsNow.find(t => t.sectionId === DRAFT_ID);
  let placement = "end";
  if (draft && !isBlankHtml(draft.html)) {
    placement = await askDraftPlacement();
    if (!placement || token !== ed.openToken) return;
  }

  const merged = mergeTabs(tabsNow, placement);
  if (!merged.html) {
    const go = await confirmDialog({
      title: "Every tab is empty",
      message: "There is no text to combine. Continue to the revision stage with an empty document?",
      confirmLabel: "Continue"
    });
    if (!go || token !== ed.openToken) return;
  }

  setEditing(false);
  const oldMain = ed.rich.getHtml();

  // Load the merged text into the (hidden) main editor and check it, before
  // anything is written.
  ed.rich.setHtml(merged.html);
  if (merged.includedHtml.length && !verifyMerge(ed.rich.getText(), merged.includedHtml)) {
    ed.rich.setHtml(oldMain);
    setEditing(true);
    showNotice("The combined text didn't match your tabs, so nothing was changed. Your tabs are untouched.", { sticky: true });
    return;
  }

  let newRevision;
  try {
    newRevision = await commitStageChange(ed.docId, ed.revision, {
      snapshot: { kind: "before-revision", mainHtml: oldMain, tabs: tabsNow },
      fields: { mainHtml: merged.html, tabs: [], stage: "revision" }
    });
  } catch (err) {
    if (token === ed.openToken) {
      ed.rich.setHtml(oldMain);
      setEditing(true);
      stageProblem(err);
    }
    return;
  }
  if (token !== ed.openToken) return;

  // It is saved. Now the local tab copies can go.
  ed.revision = newRevision;
  ed.stage = "revision";
  ed.tabs = [];
  ed.activeTabId = null;
  ed.leftSidebar.reset();
  ed.autosave.resetClean();
  setEditing(true);
  setLeftOpen(false);
  applyStageUi();
  showNotice("Your tabs were combined into one document. Return to tabs, in the left sidebar, undoes this.", { sticky: true });
}

///////////////////////////////////////////////////////////////////////////
//  Function: returnToTabs
//  Inputs: None
//  Outputs: Promise. Moves the document from "revision" back to "tabs" by
//    restoring the newest before-revision snapshot, after a warning that
//    edits made since will be lost.
///////////////////////////////////////////////////////////////////////////
async function returnToTabs() {
  if (ed.stage !== "revision" || ed.transitioning || !ed.autosave) return;
  const token = ed.openToken;

  const go = await confirmDialog({
    title: "Return to tabs?",
    message: "Your tabs will be restored exactly as they were before you moved to the revision stage. Any edits you have made to the combined essay since then will be lost.",
    confirmLabel: "Return to tabs",
    danger: true
  });
  if (!go || token !== ed.openToken) return;

  setEditing(false);
  await ed.autosave.whenIdle();
  if (token !== ed.openToken) return;

  let snapshot;
  try {
    snapshot = await getLatestSnapshot(ed.docId, "before-revision");
  } catch (err) {
    setEditing(true);
    stageProblem(err);
    return;
  }

  const tabs = snapshot ? normalizeTabs(snapshot.tabs) : [];
  if (!tabs.length) {
    setEditing(true);
    showNotice("No saved copy of your tabs was found, so the document stays in the revision stage.", { sticky: true });
    return;
  }

  // Edits made since are being thrown away on purpose; if the change fails,
  // they are marked unsaved again.
  const hadChanges = ed.autosave.isDirty();
  ed.autosave.discardBackup();

  const mainHtml = typeof snapshot.mainHtml === "string" ? snapshot.mainHtml : "";
  let newRevision;
  try {
    newRevision = await commitStageChange(ed.docId, ed.revision, {
      fields: { mainHtml, tabs, stage: "tabs" }
    });
  } catch (err) {
    if (token === ed.openToken) {
      if (hadChanges) ed.autosave.markDirty();
      setEditing(true);
      stageProblem(err);
    }
    return;
  }
  if (token !== ed.openToken) return;

  ed.revision = newRevision;
  ed.stage = "tabs";
  ed.tabs = tabs;
  ed.activeTabId = tabs.find(t => t.sectionId !== DRAFT_ID) ? tabs.find(t => t.sectionId !== DRAFT_ID).id : tabs[0].id;
  ed.rich.setHtml(mainHtml);
  ed.leftSidebar.reset();
  ed.autosave.resetClean();
  setEditing(true);
  applyStageUi();
  if (isWide()) setLeftOpen(true);
  showNotice("Your tabs were restored.", { sticky: true });
}

///////////////////////////////////////////////////////////////////////////
// The Format tab (Phase 9)
//  The essay is "formatted" when its paragraphs carry roles (data-role). The
//  look comes from editor.css, keyed by role, reading CSS custom properties
//  that formatRules.js produces for the chosen style; this section keeps the
//  editor element's fmt-on / fmt-<style> classes and those properties in step
//  with the document, and does the two things that change the essay's HTML:
//  commitFormat (apply a style, or switch style) and undoFormat. Both write a
//  Firestore transaction, so either everything is saved or nothing is.
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: refreshFormatView
//  Inputs: None
//  Outputs: Works out whether the essay is formatted, and sets the editor's
//    classes and the style's CSS custom properties to match. The classes are
//    only on the main editor, never on the tab editors, and never in the
//    saved HTML.
///////////////////////////////////////////////////////////////////////////
function refreshFormatView() {
  if (!ui.editorEl || !ed.rich) return;

  ed.formatted = ed.stage !== "tabs" && hasFormatting(ed.rich.getHtml());
  ui.editorEl.classList.toggle("fmt-on", ed.formatted);
  FORMAT_STYLES.forEach(s => ui.editorEl.classList.toggle(`fmt-${s.id}`, ed.formatted && s.id === ed.format.styleId));

  Object.entries(styleVars(ed.format.styleId)).forEach(([name, value]) => ui.editorEl.style.setProperty(name, value));
  if (ed.pageView) ed.pageView.refresh();
  if (ed.analysis) ed.analysis.render();   // its automatic checks depend on the style and on formatting
}

///////////////////////////////////////////////////////////////////////////
//  Function: formatProblemText
//  Inputs: err (from commitStageChange)
//  Outputs: A sentence for the Format tab saying why nothing was changed
///////////////////////////////////////////////////////////////////////////
function formatProblemText(err) {
  const code = err && err.code;
  console.error("EDITOR: format change failed:", code || (err && err.name));
  if (code === "revision-conflict") return "This document was changed on another device or browser tab, so nothing was changed here. Save your work, reopen the document, and try again.";
  if (code === "not-found") return "This document no longer exists, so it can't be changed.";
  return "Couldn't reach the server, so nothing was changed. Check your connection and try again.";
}

///////////////////////////////////////////////////////////////////////////
//  Function: commitFormat
//  Inputs: { html, format } (the formatted essay and the style and details
//    that produced it)
//  Outputs: Promise of { ok, message }. In ONE transaction writes a
//    before-format snapshot (the essay and format as they were), the new
//    essay, and the format. Only after that succeeds does the editor change,
//    so a failed save leaves everything exactly as it was.
///////////////////////////////////////////////////////////////////////////
async function commitFormat({ html, format }) {
  if (!ed.docId || ed.stage === "tabs") return { ok: false, message: "Combine your tabs first." };
  const token = ed.openToken;

  const oldHtml = ed.rich.getHtml();
  const oldFormat = JSON.parse(JSON.stringify(ed.format));
  const nextFormat = normalizeFormat(format);

  setEditing(false);
  let newRevision;
  try {
    newRevision = await commitStageChange(ed.docId, ed.revision, {
      snapshot: { kind: "before-format", mainHtml: oldHtml, tabs: [], format: oldFormat },
      fields: { mainHtml: html, format: nextFormat }
    });
  } catch (err) {
    if (token === ed.openToken) setEditing(true);
    return { ok: false, message: formatProblemText(err) };
  }
  if (token !== ed.openToken) return { ok: false, message: "" };

  ed.revision = newRevision;
  ed.format = nextFormat;
  ed.rich.setHtml(html);
  ed.lastFormattedHtml = ed.rich.getHtml();
  ed.autosave.resetClean();
  setEditing(true);
  refreshFormatView();
  updateWordCount();
  return { ok: true, message: "" };
}

///////////////////////////////////////////////////////////////////////////
//  Function: undoFormat
//  Inputs: None
//  Outputs: Promise of { ok, message, cancelled }. Puts back the essay and
//    style from the newest before-format snapshot and deletes that snapshot
//    in the same transaction, so pressing Undo again goes back one step
//    further. The details typed since are kept. If the essay has been edited
//    since it was formatted, asks first, because those edits would be lost.
///////////////////////////////////////////////////////////////////////////
async function undoFormat() {
  if (!ed.docId || ed.stage === "tabs" || ed.transitioning || !ed.autosave) return { ok: false, message: "Combine your tabs first." };
  const token = ed.openToken;

  const saved = await ed.autosave.flush();
  if (token !== ed.openToken) return { ok: false, message: "" };
  if (!saved) return { ok: false, message: "Your latest changes couldn't be saved yet, so nothing was undone. Try again once the status says Saved." };

  let snapshot;
  try {
    snapshot = await getLatestSnapshot(ed.docId, "before-format");
  } catch (err) {
    return { ok: false, message: formatProblemText(err) };
  }
  if (token !== ed.openToken) return { ok: false, message: "" };
  if (!snapshot) return { ok: false, message: "There is nothing to undo." };

  const edited = ed.lastFormattedHtml === null || ed.rich.getHtml() !== ed.lastFormattedHtml;
  if (edited) {
    const go = await confirmDialog({
      title: "Undo format?",
      message: "Your essay will go back to how it was before the last format. Any edits you have made since then will be lost.",
      confirmLabel: "Undo format",
      danger: true
    });
    if (!go || token !== ed.openToken) return { ok: false, cancelled: true };
  }

  const mainHtml = typeof snapshot.mainHtml === "string" ? snapshot.mainHtml : "";
  const styleId = snapshot.format && isStyleId(snapshot.format.styleId) ? snapshot.format.styleId : ed.format.styleId;
  const nextFormat = { styleId, details: ed.format.details };

  setEditing(false);
  let newRevision;
  try {
    newRevision = await commitStageChange(ed.docId, ed.revision, {
      fields: { mainHtml, format: nextFormat },
      deleteSnapshotId: snapshot.id
    });
  } catch (err) {
    if (token === ed.openToken) setEditing(true);
    return { ok: false, message: formatProblemText(err) };
  }
  if (token !== ed.openToken) return { ok: false, message: "" };

  ed.revision = newRevision;
  ed.format = nextFormat;
  ed.rich.setHtml(mainHtml);
  ed.lastFormattedHtml = ed.rich.getHtml();
  ed.autosave.resetClean();
  setEditing(true);
  refreshFormatView();
  updateWordCount();
  return { ok: true, message: "" };
}

// What the Format tab may ask of this screen.
const formatHost = {
  getState: () => ({
    hasDoc: !!ed.docId,
    stage: ed.stage,
    format: ed.format,
    formatted: ed.formatted,
    get html() { return ed.rich.getHtml(); }
  }),
  getOpenToken: () => ed.openToken,

  setStyle: (styleId) => {
    if (!isStyleId(styleId)) return;
    ed.format = { ...ed.format, styleId };
    refreshFormatView();
    if (ed.autosave) ed.autosave.markDirty();
  },

  setDetail: (id, value) => {
    if (!Object.prototype.hasOwnProperty.call(DETAIL_FIELDS, id)) return;
    const text = String(value || "").replace(/[\r\n]+/g, " ").slice(0, DETAIL_FIELDS[id].max);
    ed.format = { ...ed.format, details: { ...ed.format.details, [id]: text } };
    if (ed.autosave) ed.autosave.markDirty();
  },

  setEditing,
  analysisAllowed: () => analysisCategoryAllowed(),
  mountAnalysis: (slot) => ed.analysis.attach(slot),
  flush: () => (ed.autosave ? ed.autosave.flush() : Promise.resolve(false)),
  commit: commitFormat,
  undo: undoFormat,
  hasUndo: async () => !!(ed.docId && await getLatestSnapshot(ed.docId, "before-format"))
};

///////////////////////////////////////////////////////////////////////////
// Argument analysis (Phase 10)
//  The panel lives in the left sidebar once the essay is in the revision
//  stage, and in the Format tab for a document still drafting (one that
//  skipped the outline). The highlight is an overlay on the sheet and is
//  never part of the essay's HTML.
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: analysisCategoryAllowed
//  Outputs: false for personal narratives and lab reports, which have no
//    argument to analyze; true otherwise, including a document with no
//    template
///////////////////////////////////////////////////////////////////////////
function analysisCategoryAllowed() {
  return categoryAllowsArgumentAnalysis(ed.template ? ed.template.category : "argumentative");
}

// What the argument analysis panel may ask of this screen.
const analysisHost = {
  getState: () => ({
    hasDoc: !!ed.docId,
    docId: ed.docId,
    stage: ed.stage,
    category: ed.template ? ed.template.category : "argumentative",
    styleId: ed.format.styleId,
    formatted: ed.formatted
  }),
  getEssay: () => splitEssay(ui.editorEl),
  getOpenToken: () => ed.openToken,

  highlight: (target) => {
    if (!ed.highlighter || ed.stage === "tabs") return false;
    const found = ed.highlighter.show(target);
    // On a narrow screen the sidebars cover the essay, so close them.
    if (found && !isWide()) { setLeftOpen(false); setRightOpen(false); }
    return found;
  },
  clearHighlight: () => { if (ed.highlighter) ed.highlighter.clear(); },
  refreshHighlight: () => { if (ed.highlighter) ed.highlighter.refresh(); },

  openFormatTab: () => {
    setRightOpen(true);
    selectTab("format", { focus: false });
  }
};

// What the Outline tab and the left sidebar may ask of this screen.
const outlineHost = {
  getDoc: () => ({ stage: ed.stage, template: ed.template, outlineAnswers: ed.outlineAnswers }),
  listTemplates: () => listUserTemplates(state.currentUser.uid),
  importTemplate,
  removeTemplate,
  setAnswer,
  applyToDocument,
  confirm: confirmDialog
};

// What the Material tab and the Citations tab may ask of this screen.
const materialHost = {
  getOpenToken: () => ed.openToken,
  onChange: () => { if (ed.citations) ed.citations.refresh(); }
};

const citationsHost = {
  getAllSources: () => ed.material.getSources(),
  getReadySources: () => ed.material.getReadySources(),
  getData: () => ed.material.getData(),
  getOpenToken: () => ed.openToken,

  // "Show in source": switch to the Material tab (opening the drawer on a
  // narrow screen) and open the source on the quote's page with it marked.
  showInSource: (args) => {
    selectTab("material");
    if (!isWide()) setRightOpen(true);
    ed.material.showInSource(args);
  }
};

const leftHost = {
  getDoc: () => ({
    stage: ed.stage,
    template: ed.template,
    tabs: ed.tabs,
    activeTabId: ed.activeTabId,
    outlineAnswers: ed.outlineAnswers
  }),
  getDocId: () => ed.docId,
  selectTab: selectDocTab,
  getTabText: (id) => {
    const rich = ed.tabEditors.getRich(id);
    return rich ? rich.getText() : "";
  },
  insertFromOutline: (id, lines) => {
    const rich = ed.tabEditors.getRich(id);
    if (!rich) return;
    rich.insertParagraphs(lines);
    if (!isWide()) setLeftOpen(false);
  },
  progressToRevision,
  returnToTabs,
  mountAnalysis: (slot) => ed.analysis.attach(slot)
};

///////////////////////////////////////////////////////////////////////////
// Starting up
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: listen
//  Inputs: target, type, handler, options
//  Outputs: Adds the listener and remembers how to remove it
///////////////////////////////////////////////////////////////////////////
function listen(target, type, handler, options) {
  if (!target || !target.addEventListener) return;
  target.addEventListener(type, handler, options);
  cleanups.push(() => target.removeEventListener(type, handler, options));
}

///////////////////////////////////////////////////////////////////////////
//  Function: initEditor
//  Inputs: None
//  Outputs: Builds the editor screen and starts listening. Call once at
//    startup.
///////////////////////////////////////////////////////////////////////////
function initEditor() {
  const root = document.getElementById("ed-root");
  if (!root) throw new Error("#ed-root is missing from index.html");

  buildDom(root);
  setRightWidth(loadRightWidth());
  ed.wasWide = isWide();
  applyLayout();

  // The document to open
  on(EVENTS.OPEN_DOCUMENT, openDocument);

  // Someone signed out: forget the open document (the local backup stays).
  on(EVENTS.AUTH_CHANGED, (user) => { if (!user) endSession(); });

  // The page is scrolled by nothing while the editor shows
  on(EVENTS.SCREEN_CHANGED, ({ to }) => {
    document.documentElement.classList.toggle("ed-active", to === "editor");
    if (to === "editor") onViewportChange();
  });

  // Screen size, and the keyboard
  listen(window, "resize", onViewportChange);
  if (typeof window.matchMedia === "function") {
    const mq = window.matchMedia(WIDE_QUERY);
    if (mq.addEventListener) listen(mq, "change", onViewportChange);
  }
  if (window.visualViewport) {
    listen(window.visualViewport, "resize", onViewportChange);
    listen(window.visualViewport, "scroll", onViewportChange);
  }

  // Escape closes a drawer (a dialog handles its own Escape)
  listen(document, "keydown", (e) => {
    if (e.key !== "Escape" || isWide() || (!ed.leftOpen && !ed.rightOpen)) return;
    if (document.getElementById("modal-overlay")) return;
    if (state.currentScreen !== "editor") return;
    setLeftOpen(false);
    setRightOpen(false);
  });

  // Warn before the page is closed with unsaved changes (the local backup
  // also holds them)
  listen(window, "beforeunload", (e) => {
    if (state.currentScreen === "editor" && ed.autosave && ed.autosave.isDirty()) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
}

///////////////////////////////////////////////////////////////////////////
//  Object: editorApi
//  What later phases use to reach the editor, without importing its
//  insides:
//    flush()              save now if anything is unsaved (a tab switch or
//                         a stage change); resolves to true if saved
//    markDirty()          record a change made outside the main editor
//    getRichText()        the main editor's controller (richText.js)
//    getDocId()
//    expandLeftSidebar(), collapseLeftSidebar(), getLeftContent() (the
//                         element Phase 6 fills with the tab list)
//    selectTab(id), getTabPanel(id)  the right sidebar's tabs and panels
//    getFormat()      { styleId, details } (Phase 9); isFormatted()
///////////////////////////////////////////////////////////////////////////
const editorApi = {
  flush: () => (ed.autosave ? ed.autosave.flush() : Promise.resolve(true)),
  markDirty: () => { if (ed.autosave) ed.autosave.markDirty(); },
  getRichText: () => ed.rich,
  getDocId: () => ed.docId,
  expandLeftSidebar: () => setLeftOpen(true),
  collapseLeftSidebar: () => setLeftOpen(false),
  getLeftContent: () => (ui.leftContent || null),
  selectTab: (id) => selectTab(id),
  getStage: () => ed.stage,
  getTemplate: () => ed.template,
  getOutlineAnswers: () => ed.outlineAnswers,
  getFormat: () => ed.format,
  isFormatted: () => ed.formatted,
  getTabPanel: (id) => (ui.tabPanels ? ui.tabPanels[id] || null : null)
};

export { initEditor, editorApi };