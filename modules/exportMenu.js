///////////////////////////////////////////////////////////////////////////
// exportMenu.js
//  The top bar's Export button and its menu (Architecture 7.11). The work is
//  in exporters.js.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { exportWord, loadDocxLibrary, preparePrint, clearPrint, fileName } from "./exporters.js";

///////////////////////////////////////////////////////////////////////////
//  Function: createExportMenu
//  Inputs: { button (the Export button), getDocument }
//    getDocument() returns { html, styleId, title, stage }, or null when no
//    document is open
//  Outputs: { reset() } — call when the document is closed
///////////////////////////////////////////////////////////////////////////
function createExportMenu({ button, getDocument }) {
  const originalTitle = document.title;
  let menu = null;

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    el.className = className;
    if (text) el.textContent = text;
    return el;
  };

  function close({ focus = false } = {}) {
    if (!menu) return;
    menu.remove();
    menu = null;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
  }

  // The essay as it is on screen now, or null if it can't be exported
  function exportable() {
    const doc = getDocument();
    return doc && doc.stage !== "tabs" ? doc : null;
  }

  // The browser suggests the page's title as the PDF's file name
  function prepare(doc) {
    preparePrint(doc);
    document.title = fileName(doc.title);
  }

  async function word(item, status) {
    const doc = exportable();
    if (!doc) return;
    item.disabled = true;
    status.textContent = "Making your Word file…";
    try {
      await exportWord(doc);
      status.textContent = "Downloaded. Check your Downloads folder.";
    } catch (err) {
      console.error("EXPORT: Word export failed:", err);
      status.textContent = "Couldn't make the Word file. Check your connection and try again.";
    }
    item.disabled = false;
  }

  function pdf() {
    const doc = exportable();
    if (!doc) return;
    close();
    prepare(doc);
    window.print();   // must run directly from the tap, or iPad Safari ignores it
  }

  function open() {
    const doc = getDocument();
    if (!doc) return;

    menu = make("div", "ed-export-menu");
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", "Export");

    if (doc.stage === "tabs") {
      menu.appendChild(make("p", "ed-export-note", "Combine your tabs before exporting: press Progress to Revision Stage in the left sidebar."));
    } else {
      const status = make("p", "ed-export-note");
      status.setAttribute("role", "status");

      const wordItem = make("button", "btn-secondary", "Word (.docx)");
      wordItem.type = "button";
      wordItem.addEventListener("click", () => word(wordItem, status));

      const pdfItem = make("button", "btn-secondary", "PDF");
      pdfItem.type = "button";
      pdfItem.addEventListener("click", pdf);

      menu.append(wordItem, pdfItem,
        make("p", "ed-export-note", "For PDF, choose Save as PDF and turn off headers and footers. On iPad, pinch the print preview open, then tap Share."),
        status);

      loadDocxLibrary().catch(() => { });
    }

    document.body.appendChild(menu);
    const box = button.getBoundingClientRect();
    menu.style.top = `${box.bottom + 6}px`;
    menu.style.right = `${Math.max(8, document.documentElement.clientWidth - box.right)}px`;
    button.setAttribute("aria-expanded", "true");
    const first = menu.querySelector("button");
    if (first) first.focus();
  }

  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => (menu ? close() : open()));

  document.addEventListener("pointerdown", e => {
    document.title = originalTitle;
    if (menu && !menu.contains(e.target) && e.target !== button) close();
  });
  document.addEventListener("keydown", e => {
    if (menu && e.key === "Escape") { e.stopPropagation(); close({ focus: true }); }
  }, true);

  // The browser's own Print command prints the essay too
  window.addEventListener("beforeprint", () => {
    const doc = exportable();
    if (doc) prepare(doc);
    else clearPrint();
  });

  return {
    reset() {
      close();
      clearPrint();
      document.title = originalTitle;
    }
  };
}

export { createExportMenu };