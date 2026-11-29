///////////////////////////////////////////////////////////////////////////
// commands.js
//  The only file in the app that calls document.execCommand. That function
//  is officially deprecated, but it works in every browser and keeps the
//  native undo stack, so the editor uses it through this one wrapper. If it
//  is ever removed, only this file has to change (Architecture 7.1).
//
//  Every function here acts on the current selection, so the caller makes
//  sure the editor has focus first. Each returns true if the browser did
//  the thing.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const FORMATS = ["bold", "italic", "underline"];

///////////////////////////////////////////////////////////////////////////
//  Function: exec
//  Inputs: name (a command), value (optional)
//  Outputs: true if the browser ran the command; false if it refused or
//    doesn't support execCommand
///////////////////////////////////////////////////////////////////////////
function exec(name, value = null) {
  if (typeof document.execCommand !== "function") return false;
  try {
    return document.execCommand(name, false, value) === true;
  } catch (err) {
    console.error(`COMMANDS: "${name}" failed:`, err);
    return false;
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: setupEditing
//  Inputs: None
//  Outputs: Asks the browser to make a paragraph (<p>) when Enter is
//    pressed, rather than a <div>. Safe to call more than once.
///////////////////////////////////////////////////////////////////////////
function setupEditing() {
  exec("defaultParagraphSeparator", "p");
}

///////////////////////////////////////////////////////////////////////////
//  Function: toggleFormat
//  Inputs: name — "bold", "italic", or "underline"
//  Outputs: Toggles that format on the selection (or at the caret); true if
//    the browser did it
///////////////////////////////////////////////////////////////////////////
function toggleFormat(name) {
  if (!FORMATS.includes(name)) return false;
  return exec(name);
}

///////////////////////////////////////////////////////////////////////////
//  Function: formatState
//  Inputs: name — "bold", "italic", or "underline"
//  Outputs: true if that format is on at the selection. Used to show which
//    toolbar buttons are pressed.
///////////////////////////////////////////////////////////////////////////
function formatState(name) {
  if (!FORMATS.includes(name) || typeof document.queryCommandState !== "function") return false;
  try {
    return document.queryCommandState(name) === true;
  } catch {
    return false;
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: insertParagraphBreak
//  Inputs: None
//  Outputs: Splits the current paragraph at the caret (like pressing Enter)
///////////////////////////////////////////////////////////////////////////
function insertParagraphBreak() {
  return exec("insertParagraph");
}

///////////////////////////////////////////////////////////////////////////
//  Function: insertTextFallback
//  Inputs: text (one line, no line breaks)
//  Outputs: Puts the text into the current selection by editing the DOM
//    directly. Used only if the browser's insertText fails. It can't be
//    undone with the browser's undo, but it keeps the student's text.
///////////////////////////////////////////////////////////////////////////
function insertTextFallback(text) {
  const selection = window.getSelection && window.getSelection();
  if (!selection || selection.rangeCount === 0) return false;

  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

///////////////////////////////////////////////////////////////////////////
//  Function: insertPlainText
//  Inputs: text (any text; line breaks start new paragraphs)
//  Outputs: Inserts the text at the caret, replacing any selection, as
//    plain text with no formatting. Each line break becomes a paragraph
//    break. Uses the browser's own insert command, so Undo works. This is
//    also what paste and "Add Directly From Outline" use.
///////////////////////////////////////////////////////////////////////////
function insertPlainText(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let done = true;

  lines.forEach((line, i) => {
    if (line !== "") {
      if (!exec("insertText", line)) done = insertTextFallback(line) && done;
    }
    if (i < lines.length - 1) {
      if (!insertParagraphBreak()) done = false;
    }
  });

  return done;
}

///////////////////////////////////////////////////////////////////////////
//  Function: undo and redo
//  Inputs: None
//  Outputs: Steps back or forward through the editor's undo history
///////////////////////////////////////////////////////////////////////////
function undo() {
  return exec("undo");
}

function redo() {
  return exec("redo");
}

export {
  FORMATS,
  setupEditing,
  toggleFormat,
  formatState,
  insertParagraphBreak,
  insertPlainText,
  undo,
  redo
};