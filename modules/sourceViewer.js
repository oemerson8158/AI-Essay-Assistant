///////////////////////////////////////////////////////////////////////////
// sourceViewer.js
//  The Material tab's source viewer (Architecture 7.9, Build Plan 7.6): one
//  source's text, page by page, with Previous and Next, jump to page, a find
//  box, and "Show in source", which opens a page and marks the words a quote
//  came from.
//
//  Page numbers: a PDF page shows its printed label when the PDF has one
//  (otherwise its position). A Word or text file has no real pages, so its
//  pieces are called "Part N of M" and the viewer says so, rather than
//  showing page numbers that mean nothing.
//
//  All source text is put on the page with textContent; the marks are
//  <mark> elements built around text nodes, never parsed from a string.
//
//  createSourceViewer({ container, loadPages(sourceId), onBack() }) returns
//    open(source, { pageIndex, highlight })  show a source (highlight is
//                                            { start, end } in that page)
//    close()                                  empty the container
//    isOpen()
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";

const MAX_FIND_MATCHES = 500;

function createSourceViewer({ container, loadPages, onBack }) {
  let source = null;
  let pages = [];
  let position = 0;            // index into pages (not page.index)
  let quoteMark = null;        // { pageIndex, start, end } from Show in source
  let matches = [];            // [{ pos, start, end }] for the current find
  let matchAt = -1;
  let findText = "";
  let loadToken = 0;

  const els = {};

  // ---- Names ----

  const pageName = (page) => {
    if (!source.paged) return `Part ${position + 1}`;
    return `Page ${page.label || page.index + 1}`;
  };

  // ---- Drawing the text with marks ----

  function appendMarked(target, text, ranges) {
    let at = 0;
    ranges.forEach(range => {
      if (range.start > at) target.appendChild(document.createTextNode(text.slice(at, range.start)));
      const mark = document.createElement("mark");
      mark.className = range.className;
      mark.textContent = text.slice(range.start, range.end);
      target.appendChild(mark);
      at = range.end;
    });
    if (at < text.length) target.appendChild(document.createTextNode(text.slice(at)));
  }

  function rangesForPage() {
    const page = pages[position];
    const ranges = [];

    if (quoteMark && quoteMark.pageIndex === page.index) {
      ranges.push({ start: quoteMark.start, end: quoteMark.end, className: "sv-quote" });
    }
    matches.forEach((m, i) => {
      if (m.pos !== position) return;
      ranges.push({ start: m.start, end: m.end, className: i === matchAt ? "sv-match sv-current" : "sv-match" });
    });

    // Marks can't overlap, so a find match inside the quote mark is skipped.
    ranges.sort((a, b) => a.start - b.start);
    const clean = [];
    ranges.forEach(r => {
      const last = clean[clean.length - 1];
      if (!last || r.start >= last.end) clean.push(r);
    });
    return clean;
  }

  function renderPage({ scroll = true } = {}) {
    const page = pages[position];
    els.text.textContent = "";
    appendMarked(els.text, page.text, rangesForPage());

    els.label.textContent = source.paged
      ? `${pageName(page)} (${position + 1} of ${pages.length})`
      : `Part ${position + 1} of ${pages.length}`;
    els.prev.disabled = position === 0;
    els.next.disabled = position === pages.length - 1;
    els.jump.value = "";
    els.findInfo.textContent = findText
      ? (matches.length ? `${matchAt + 1} of ${matches.length}${matches.length >= MAX_FIND_MATCHES ? "+" : ""}` : "No matches")
      : "";
    els.findPrev.disabled = els.findNext.disabled = matches.length === 0;

    if (scroll) {
      const target = els.text.querySelector(".sv-current") || els.text.querySelector(".sv-quote");
      if (target && target.scrollIntoView) target.scrollIntoView({ block: "center" });
      else if (els.text.scrollTo) els.text.scrollTo(0, 0);
    }
  }

  function go(newPosition) {
    if (newPosition < 0 || newPosition >= pages.length) return;
    position = newPosition;
    renderPage();
  }

  // ---- Find ----

  function runFind(text) {
    findText = text.trim();
    matches = [];
    matchAt = -1;
    if (findText) {
      const needle = findText.toLowerCase();
      outer: for (let pos = 0; pos < pages.length; pos++) {
        const hay = pages[pos].text.toLowerCase();
        let from = 0;
        for (;;) {
          const at = hay.indexOf(needle, from);
          if (at === -1) break;
          matches.push({ pos, start: at, end: at + needle.length });
          if (matches.length >= MAX_FIND_MATCHES) break outer;
          from = at + needle.length;
        }
      }
      if (matches.length) {
        // Start at the first match on or after the current page.
        matchAt = Math.max(0, matches.findIndex(m => m.pos >= position));
        position = matches[matchAt].pos;
      }
    }
    renderPage();
  }

  function stepMatch(direction) {
    if (!matches.length) return;
    matchAt = (matchAt + direction + matches.length) % matches.length;
    position = matches[matchAt].pos;
    renderPage();
  }

  // ---- Jump ----

  function jumpTo(raw) {
    const wanted = raw.trim();
    if (!wanted) return;
    // A printed page label first ("xii", "214"), then a position.
    let target = source.paged ? pages.findIndex(p => p.label === wanted) : -1;
    if (target === -1 && /^\d+$/.test(wanted)) target = Number(wanted) - 1;
    if (target >= 0 && target < pages.length) go(target);
    else els.jump.setCustomValidity && els.jump.setCustomValidity("");
  }

  // ---- Building ----

  function build() {
    container.textContent = "";

    const back = h("button", { type: "button", class: "btn-secondary sv-back", text: "\u2190 Back" });
    back.addEventListener("click", () => onBack());

    els.label = h("span", { class: "sv-label", "aria-live": "polite" });
    els.prev = h("button", { type: "button", class: "btn-secondary sv-step", "aria-label": "Previous page", text: "\u2039 Previous" });
    els.next = h("button", { type: "button", class: "btn-secondary sv-step", "aria-label": "Next page", text: "Next \u203a" });
    els.prev.addEventListener("click", () => go(position - 1));
    els.next.addEventListener("click", () => go(position + 1));

    els.jump = h("input", { type: "text", class: "tpl-input sv-jump", inputmode: "numeric", "aria-label": source.paged ? "Jump to page" : "Jump to part", placeholder: source.paged ? "Page" : "Part" });
    const goBtn = h("button", { type: "button", class: "btn-secondary sv-go", text: "Go" });
    goBtn.addEventListener("click", () => jumpTo(els.jump.value));
    els.jump.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); jumpTo(els.jump.value); } });

    els.find = h("input", { type: "search", class: "tpl-input sv-find", "aria-label": "Find in this source", placeholder: "Find in this source" });
    els.find.addEventListener("keydown", e => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (els.find.value.trim() === findText && matches.length) stepMatch(e.shiftKey ? -1 : 1);
      else runFind(els.find.value);
    });
    const findBtn = h("button", { type: "button", class: "btn-secondary sv-go", text: "Find" });
    findBtn.addEventListener("click", () => runFind(els.find.value));
    els.findPrev = h("button", { type: "button", class: "btn-secondary sv-step", "aria-label": "Previous match", text: "\u2191" });
    els.findNext = h("button", { type: "button", class: "btn-secondary sv-step", "aria-label": "Next match", text: "\u2193" });
    els.findPrev.addEventListener("click", () => stepMatch(-1));
    els.findNext.addEventListener("click", () => stepMatch(1));
    els.findInfo = h("span", { class: "sv-find-info", "aria-live": "polite" });

    els.text = h("div", { class: "sv-text", tabindex: "0", role: "region", "aria-label": `Text of ${source.name}` });

    container.append(
      back,
      h("h4", { class: "sv-title", text: source.name }),
      source.paged ? null : h("p", { class: "tool-hint sv-note", text: "This file has no page numbers. It is shown in reading pieces." }),
      h("div", { class: "sv-nav" }, els.prev, els.label, els.next),
      h("div", { class: "sv-row" }, els.jump, goBtn),
      h("div", { class: "sv-row" }, els.find, findBtn),
      h("div", { class: "sv-row sv-find-row" }, els.findPrev, els.findNext, els.findInfo),
      els.text
    );
  }

  return {
    ///////////////////////////////////////////////////////////////////////
    //  Function: open
    //  Inputs: newSource (metadata), options ({ pageIndex, highlight })
    //    pageIndex — the page's index (as stored), to open on
    //    highlight — { start, end } within that page to mark
    //  Outputs: Promise — resolves when shown (or when it could not load,
    //    in which case the container says so)
    ///////////////////////////////////////////////////////////////////////
    async open(newSource, { pageIndex = 0, highlight = null } = {}) {
      const mine = ++loadToken;
      source = newSource;
      findText = "";
      matches = [];
      matchAt = -1;
      quoteMark = null;

      container.textContent = "";
      container.appendChild(h("p", { class: "tool-hint", text: "Loading\u2026" }));

      let loaded;
      try {
        loaded = await loadPages(source.id);
      } catch (err) {
        console.error("VIEWER: couldn't load pages:", err);
        if (mine !== loadToken) return;
        container.textContent = "";
        const back = h("button", { type: "button", class: "btn-secondary sv-back", text: "\u2190 Back" });
        back.addEventListener("click", () => onBack());
        container.append(back, h("p", { class: "wizard-error", text: "Couldn't load this source. Check your connection and try again." }));
        return;
      }
      if (mine !== loadToken) return;

      pages = loaded;
      if (!pages.length) {
        container.textContent = "";
        const back = h("button", { type: "button", class: "btn-secondary sv-back", text: "\u2190 Back" });
        back.addEventListener("click", () => onBack());
        container.append(back, h("p", { class: "tool-hint", text: "This source has no text to show." }));
        return;
      }

      position = Math.max(0, pages.findIndex(p => p.index === pageIndex));
      if (highlight && Number.isInteger(highlight.start) && Number.isInteger(highlight.end) && highlight.end > highlight.start) {
        const page = pages[position];
        quoteMark = { pageIndex: page.index, start: Math.max(0, highlight.start), end: Math.min(page.text.length, highlight.end) };
      }

      build();
      renderPage();
    },

    close() {
      loadToken++;
      source = null;
      pages = [];
      container.textContent = "";
    },

    isOpen: () => source !== null
  };
}

export { createSourceViewer };