///////////////////////////////////////////////////////////////////////////
// richText.js
//  Turns an element into the essay's typing area and keeps it well behaved:
//    - it is a native contenteditable element, and Enter makes paragraphs
//    - paste is always plain text (line breaks become paragraphs), so
//      formatting from Word or Google Docs never comes in; the Format tab
//      owns formatting (Architecture 7.1)
//    - dropping text or files into it is refused
//    - an emptied editor goes back to a single empty paragraph
//    - the HTML read out of it is sanitized
//
//  Each tab gets its own editor element made by this function (Phase 6), so
//  every tab keeps its own undo history and scroll position.
//
//  The controller it returns:
//    getHtml()        the essay as sanitized HTML ("" if empty)
//    setHtml(html)    replaces the content (sanitized first)
//    getText()        the essay as plain text, one line per paragraph
//    getSelectionText()  the selected text, or "" if the selection is
//                     outside the editor
//    isEmpty()        true if there is no text
//    insertText(text) inserts plain text at the caret (undoable)
//    insertParagraphs(lines) inserts each line as its own paragraph at the
//                     caret, or at the end if the editor has no remembered
//                     caret (undoable); used by "Add Directly From Outline"
//    setEditable(bool) turns typing on or off (during a stage change)
//    hasFocus(), focus()
//    destroy()        removes every listener it added
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { sanitizeHtml, plainTextOf } from "./sanitize.js";
import { setupEditing, insertPlainText } from "./commands.js";

const EMPTY_HTML = "<p><br></p>";

///////////////////////////////////////////////////////////////////////////
//  Function: createRichText
//  Inputs: editor (the element to make editable), options:
//    onChange() — called after the content changes
//    onSelectionChange() — called when the selection moves inside the editor
//    placeholder — text shown while the editor is empty
//  Outputs: The controller described at the top of this file
///////////////////////////////////////////////////////////////////////////
function createRichText(editor, { onChange = () => {}, onSelectionChange = () => {}, placeholder = "" } = {}) {
  editor.setAttribute("contenteditable", "true");
  editor.setAttribute("role", "textbox");
  editor.setAttribute("aria-multiline", "true");
  editor.setAttribute("spellcheck", "true");
  editor.setAttribute("autocapitalize", "sentences");
  editor.setAttribute("autocorrect", "on");
  if (placeholder) editor.setAttribute("data-placeholder", placeholder);

  const listeners = []; // [target, type, handler] for destroy()
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    listeners.push([target, type, handler, options]);
  };

  ///////////////////////////////////////////////////////////////////////////
  //  Function: selectionInside
  //  Inputs: None
  //  Outputs: true if the current selection is inside the editor
  ///////////////////////////////////////////////////////////////////////////
  const selectionInside = () => {
    const selection = window.getSelection && window.getSelection();
    return !!(selection && selection.rangeCount > 0 && editor.contains(selection.anchorNode));
  };

  ///////////////////////////////////////////////////////////////////////////
  //  Function: isEmpty
  //  Inputs: None
  //  Outputs: true if the editor holds no text
  ///////////////////////////////////////////////////////////////////////////
  const isEmpty = () => (editor.textContent || "").trim() === "" && editor.querySelectorAll("p, h1, h2, h3, blockquote").length <= 1;

  const updateEmptyClass = () => editor.classList.toggle("is-empty", isEmpty());

  ///////////////////////////////////////////////////////////////////////////
  //  Function: ensureStructure
  //  Inputs: None
  //  Outputs: If the editor has been emptied (or holds only a stray <br>),
  //    restores a single empty paragraph and puts the caret in it
  ///////////////////////////////////////////////////////////////////////////
  const ensureStructure = () => {
    const first = editor.firstChild;
    const bare = !first || (editor.childNodes.length === 1 && first.nodeName === "BR");
    if (!bare) return;

    editor.innerHTML = EMPTY_HTML;
    if (document.activeElement === editor && window.getSelection) {
      const range = document.createRange();
      range.setStart(editor.firstChild, 0);
      range.collapse(true);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };

  const notifyChange = () => {
    ensureStructure();
    updateEmptyClass();
    onChange();
  };

  // ---- Input ----
  listen(editor, "input", notifyChange);

  listen(editor, "focus", () => setupEditing());

  // ---- Paste is always plain text ----
  listen(editor, "paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
    if (!text) return;
    insertPlainText(text);
    notifyChange();
  });

  // ---- Dropping is refused: no files, images, or rich text can come in ----
  listen(editor, "drop", (e) => e.preventDefault());
  listen(editor, "beforeinput", (e) => {
    if (e.inputType === "insertFromDrop" || e.inputType === "insertFromPasteAsQuotation") e.preventDefault();
  });

  // ---- Selection ----
  // The last caret or selection inside the editor is remembered, because
  // tapping a button elsewhere (an iPad especially) can lose it.
  let lastRange = null;
  listen(document, "selectionchange", () => {
    if (selectionInside()) {
      try { lastRange = window.getSelection().getRangeAt(0).cloneRange(); } catch { /* keep the old one */ }
      onSelectionChange();
    }
  });

  const putCaretAtEnd = () => {
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  };

  // Focus the editor and put the caret back where it last was (or at the end).
  const restoreCaret = () => {
    editor.focus({ preventScroll: true });
    if (selectionInside()) return;
    if (lastRange && editor.contains(lastRange.startContainer) && editor.contains(lastRange.endContainer)) {
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(lastRange);
    } else {
      putCaretAtEnd();
    }
  };

  // Is there text before and after the caret within its paragraph?
  const caretContext = () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return { before: false, after: false };
    const range = selection.getRangeAt(0);
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const block = startEl && startEl.closest ? startEl.closest("p, h1, h2, h3, blockquote") : null;
    if (!block || !editor.contains(block)) return { before: false, after: false };

    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(range.startContainer, range.startOffset);
    const after = document.createRange();
    after.selectNodeContents(block);
    after.setStart(range.endContainer, range.endOffset);
    return { before: before.toString().trim() !== "", after: after.toString().trim() !== "" };
  };

  updateEmptyClass();

  return {
    element: editor,

    getHtml() {
      return isEmpty() ? "" : sanitizeHtml(editor.innerHTML);
    },

    setHtml(html) {
      editor.innerHTML = sanitizeHtml(html) || EMPTY_HTML;
      updateEmptyClass();
    },

    getText() {
      return plainTextOf(editor.innerHTML);
    },

    getSelectionText() {
      return selectionInside() ? String(window.getSelection()) : "";
    },

    isEmpty,

    insertText(text) {
      if (document.activeElement !== editor) editor.focus({ preventScroll: true });
      const done = insertPlainText(text);
      notifyChange();
      return done;
    },

    insertParagraphs(lines) {
      const clean = (Array.isArray(lines) ? lines : []).map(l => String(l).replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
      if (!clean.length) return false;
      restoreCaret();
      const context = caretContext();
      let text = clean.join("\n");
      if (context.before) text = "\n" + text;
      if (context.after) text += "\n";
      const done = insertPlainText(text);
      notifyChange();
      return done;
    },

    setEditable(on) {
      editor.setAttribute("contenteditable", on ? "true" : "false");
    },

    hasFocus() {
      return document.activeElement === editor;
    },

    focus() {
      editor.focus({ preventScroll: true });
    },

    destroy() {
      listeners.forEach(([target, type, handler, options]) => target.removeEventListener(type, handler, options));
      listeners.length = 0;
    }
  };
}

export { createRichText, EMPTY_HTML };