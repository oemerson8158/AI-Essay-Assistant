///////////////////////////////////////////////////////////////////////////
// argumentHighlight.js
//  The temporary highlight for a finding (Architecture 7.7, Build Plan
//  10.4). Clicking a finding scrolls to its passage and marks it with an
//  overlay drawn from the passage's client rectangles. Nothing is ever
//  written into the essay: the overlay is a separate layer on the sheet, so
//  it cannot be saved, copied, exported, or counted as text.
//
//  rangeForSnippet(blockEl, snippet) finds where a snippet sits inside a
//  paragraph, as a DOM Range. The snippet was verified earlier against a
//  normalized copy of the text (spacing, quotation marks, dashes), so this
//  maps a match in the normalized text back to the real text nodes, across
//  <i>, <b>, <u> and <br>.
//
//  createHighlighter({ sheet, scroll, getEssay, onLost }) draws it. The
//  overlay is repositioned on scroll, window resize, and edit; if an edit
//  removes the passage, the highlight is cleared and onLost() is called so
//  the panel can mark the finding "text changed".
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { normalizeWithMap, stripOuterQuotes } from "./quoteVerify.js";
import { findSnippet } from "./argumentModel.js";

const HIDE_AFTER_MS = 9000;
const PAD = 2;

///////////////////////////////////////////////////////////////////////////
//  Function: collectText
//  Inputs: blockEl
//  Outputs: { raw, segments } raw is the block's text with each <br> as a
//    space; segments is [{ node, start, end }] giving each text node's span
//    in raw
///////////////////////////////////////////////////////////////////////////
function collectText(blockEl) {
  let raw = "";
  const segments = [];
  const walker = blockEl.ownerDocument.createTreeWalker(blockEl, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === 3) {
      segments.push({ node, start: raw.length, end: raw.length + node.nodeValue.length });
      raw += node.nodeValue;
    } else if (node.localName === "br") {
      raw += " ";
    }
  }
  return { raw, segments };
}

///////////////////////////////////////////////////////////////////////////
//  Function: positionAt
//  Inputs: segments, index (a position in raw), preferEnd
//  Outputs: { node, offset } the text node and offset for that position.
//    For an end position, a position on the boundary between two nodes is
//    taken as the end of the earlier node.
///////////////////////////////////////////////////////////////////////////
function positionAt(segments, index, preferEnd) {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (preferEnd ? (index > s.start && index <= s.end) : (index >= s.start && index < s.end)) {
      return { node: s.node, offset: index - s.start };
    }
  }
  const last = segments[segments.length - 1];
  return last ? { node: last.node, offset: last.node.nodeValue.length } : null;
}

///////////////////////////////////////////////////////////////////////////
//  Function: rangeForSnippet
//  Inputs: blockEl (a paragraph in the editor), snippet
//  Outputs: A Range around the snippet, or null if it isn't in the block. An
//    empty snippet gives a Range around the whole block.
///////////////////////////////////////////////////////////////////////////
function rangeForSnippet(blockEl, snippet) {
  const doc = blockEl.ownerDocument;
  const range = doc.createRange();

  const wanted = String(snippet || "").trim();
  if (!wanted) {
    range.selectNodeContents(blockEl);
    return range;
  }

  const { raw, segments } = collectText(blockEl);
  if (!segments.length) return null;

  const hay = normalizeWithMap(raw);
  const needle = normalizeWithMap(stripOuterQuotes(wanted)).norm.toLowerCase();
  if (!needle) return null;

  const at = hay.norm.toLowerCase().indexOf(needle);
  if (at === -1) return null;

  const lastNorm = at + needle.length - 1;
  const rawStart = hay.map[at];
  let rawEnd = hay.map[lastNorm] + 1;
  if (raw.codePointAt(hay.map[lastNorm]) > 0xffff) rawEnd++;

  const from = positionAt(segments, rawStart, false);
  const to = positionAt(segments, rawEnd, true);
  if (!from || !to) return null;

  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

///////////////////////////////////////////////////////////////////////////
//  Function: tidyRects
//  Inputs: rects (a DOMRectList or array)
//  Outputs: The rectangles with slivers removed and any rectangle that sits
//    wholly inside another removed (an inline <i> inside a line reports its
//    own box as well as the line's)
///////////////////////////////////////////////////////////////////////////
function tidyRects(rects) {
  const list = Array.from(rects).filter(r => r.width > 1 && r.height > 1);
  return list.filter((r, i) => !list.some((o, j) =>
    j !== i &&
    o.left <= r.left + 0.5 && o.right >= r.right - 0.5 && o.top <= r.top + 0.5 && o.bottom >= r.bottom - 0.5 &&
    (o.width > r.width || o.height > r.height || j < i)
  ));
}

///////////////////////////////////////////////////////////////////////////
//  Function: createHighlighter
//  Inputs: { sheet (the page element the overlay sits on), scroll (the
//    element that scrolls the essay), getEssay() (a fresh splitEssay of the
//    live editor), onLost() }
//  Outputs: { show, clear, refresh, destroy }
//    show({ snippet, p }) scrolls to the passage and highlights it; returns
//      true, or false if the passage can't be found (it has changed)
///////////////////////////////////////////////////////////////////////////
function createHighlighter({ sheet, scroll, getEssay, onLost = () => {} }) {
  const layer = document.createElement("div");
  layer.className = "arg-hl-layer";
  layer.setAttribute("aria-hidden", "true");
  sheet.appendChild(layer);

  let current = null;       // { snippet, p }
  let timer = null;

  function clear() {
    current = null;
    clearTimeout(timer);
    layer.textContent = "";
  }

  // Find the passage in the live editor as a Range, or null.
  function locate(target) {
    const essay = getEssay();
    if (target.snippet) {
      const hit = findSnippet(essay, target.snippet, target.p);
      return hit ? rangeForSnippet(hit.el, target.snippet) : null;
    }
    const block = essay.body[target.p];
    return block ? rangeForSnippet(block.el, "") : null;
  }

  function draw(range) {
    layer.textContent = "";
    const sheetBox = sheet.getBoundingClientRect();
    const rects = tidyRects(range.getClientRects());
    const useRects = rects.length ? rects : [range.getBoundingClientRect()];

    useRects.forEach(r => {
      const box = document.createElement("div");
      box.className = "arg-hl";
      box.style.left = `${r.left - sheetBox.left - sheet.clientLeft - PAD}px`;
      box.style.top = `${r.top - sheetBox.top - sheet.clientTop - PAD}px`;
      box.style.width = `${r.width + PAD * 2}px`;
      box.style.height = `${r.height + PAD * 2}px`;
      layer.appendChild(box);
    });
    return useRects[0];
  }

  // Redraw in place (scroll, resize, or an edit moved things). If the passage
  // is gone, clear it and say so.
  function refresh() {
    if (!current) return;
    const range = locate(current);
    if (!range) {
      clear();
      onLost();
      return;
    }
    draw(range);
  }

  function show(target) {
    clear();
    const range = locate(target);
    if (!range) return false;

    current = { snippet: target.snippet || "", p: target.p };
    const first = draw(range);

    // Bring it into view, a third of the way down the pane.
    const pane = scroll.getBoundingClientRect();
    const delta = first.top - pane.top - pane.height / 3;
    if (typeof scroll.scrollTo === "function") scroll.scrollTo({ top: scroll.scrollTop + delta, behavior: "smooth" });
    else scroll.scrollTop += delta;

    timer = setTimeout(clear, HIDE_AFTER_MS);
    return true;
  }

  const onScroll = () => refresh();
  const onResize = () => refresh();
  const onKey = e => { if (e.key === "Escape") clear(); };

  scroll.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize);
  document.addEventListener("keydown", onKey);

  return {
    show,
    clear,
    refresh,
    isShowing: () => !!current,
    destroy() {
      clear();
      scroll.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("keydown", onKey);
      layer.remove();
    }
  };
}

export { rangeForSnippet, tidyRects, createHighlighter };