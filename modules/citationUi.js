///////////////////////////////////////////////////////////////////////////
// citationUi.js
//  Small pieces the two citation cards share: drawing a formatted citation
//  (with its italics), the "heads up" chips, a style dropdown that stays in
//  step across cards, and Copy, which puts the citation on the clipboard as
//  both rich text (so italics survive a paste into Word or Google Docs) and
//  plain text.
//
//  All text goes on the page as text nodes. The only HTML ever made is the
//  copy that goes on the clipboard, and formatReference/formatInText escape
//  every character of it.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { STYLES } from "./citationFormatters.js";

///////////////////////////////////////////////////////////////////////////
//  Function: renderParts
//  Inputs: el, parts ([{ text, italic }])
//  Outputs: Replaces el's contents with the parts, italic ones in <i>
///////////////////////////////////////////////////////////////////////////
function renderParts(el, parts) {
  el.textContent = "";
  parts.forEach(part => el.appendChild(part.italic ? h("i", {}, part.text) : document.createTextNode(part.text)));
}

///////////////////////////////////////////////////////////////////////////
//  Function: renderChips
//  Inputs: list (a <ul>), chips ([{ kind, text }])
//  Outputs: Replaces the list's contents with one item per chip
///////////////////////////////////////////////////////////////////////////
function renderChips(list, chips) {
  list.textContent = "";
  list.hidden = chips.length === 0;
  chips.forEach(chip => list.appendChild(h("li", { class: `cg-chip cg-chip-${chip.kind}`, text: chip.text })));
}

///////////////////////////////////////////////////////////////////////////
//  Function: copyFormatted
//  Inputs: out ({ text, html } from a formatter), button, textEl (the
//    element showing the citation, used if the clipboard is unavailable)
//  Outputs: Promise. Copies as rich text and plain text where the browser
//    allows it, and as plain text otherwise. If copying isn't allowed at
//    all, the citation is selected so the student can copy it by hand.
///////////////////////////////////////////////////////////////////////////
async function copyFormatted(out, button, textEl) {
  const done = () => {
    button.textContent = "Copied";
    setTimeout(() => { button.textContent = "Copy"; }, 1500);
  };

  try {
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([out.html], { type: "text/html" }),
        "text/plain": new Blob([out.text], { type: "text/plain" })
      })]);
    } else {
      await navigator.clipboard.writeText(out.text);
    }
    done();
  } catch {
    try {
      await navigator.clipboard.writeText(out.text);
      done();
    } catch {
      const range = document.createRange();
      range.selectNodeContents(textEl);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Press Ctrl+C or Cmd+C";
    }
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: createStyleSelect
//  Inputs: session, id (the element id), onChange(styleId)
//  Outputs: { el, sync } — a dropdown of the four styles. Choosing one sets
//    the session's style (shared by every card); sync() sets the dropdown to
//    the session's style, for when another card changed it.
///////////////////////////////////////////////////////////////////////////
function createStyleSelect(session, id, onChange) {
  const el = h("select", { class: "tpl-input cg-style", id, "aria-label": "Citation style" },
    STYLES.map(s => h("option", { value: s.id, text: s.name }))
  );
  el.value = session.getStyle();
  el.addEventListener("change", () => { session.setStyle(el.value); onChange(el.value); });
  return { el, sync: () => { el.value = session.getStyle(); } };
}

export { renderParts, renderChips, copyFormatted, createStyleSelect };