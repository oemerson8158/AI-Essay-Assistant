///////////////////////////////////////////////////////////////////////////
// quoteFinder.js
//  The quote finder card (Architecture 7.10 card C, Build Plan 7.7): the
//  student describes the quote they want, and the app finds it in their
//  source material.
//
//  The searching itself is quoteSearch.js. This file is the card: a text
//  box, an optional source filter, Find Quote (and Stop while it runs), and a
//  result that is either a VERIFIED quote with its source and page, with
//  Copy and Show in source, or the message "Sorry, couldn't find a quote
//  matching that description." Nothing else is ever shown as a quote.
//
//  createQuoteFinderCard({ host }) returns { el, refresh() }. The host:
//    getAllSources()      every source (any index status)
//    getReadySources()    only the sources that can be searched
//    getData()            { pages(id), vectors(source) }
//    getOpenToken()       as in materialTab.js
//    showInSource(args)   open a source in the Material tab's viewer
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { findQuote, NOT_FOUND_MESSAGE } from "./quoteSearch.js";
import { embedTexts, pickQuote } from "./api.js";

const MAX_DESCRIPTION_CHARS = 500;

function createQuoteFinderCard({ host }) {
  let running = false;
  let stopRequested = false;
  let runId = 0;
  const openToken = () => host.getOpenToken();

  const description = h("textarea", {
    class: "tpl-textarea qf-box",
    id: "qf-description",
    rows: "3",
    maxlength: String(MAX_DESCRIPTION_CHARS),
    placeholder: "For example: a statistic about how many students use phones in class"
  });

  const filter = h("select", { class: "tpl-input qf-filter", id: "qf-source", "aria-label": "Which source to search" });
  const hint = h("p", { class: "tool-hint qf-hint" });
  const find = h("button", { type: "button", class: "btn-primary qf-find", text: "Find Quote" });
  const stop = h("button", { type: "button", class: "btn-secondary qf-stop", text: "Stop" });
  stop.hidden = true;
  const status = h("p", { class: "wizard-status qf-status", role: "status", "aria-live": "polite" });
  const result = h("div", { class: "qf-result" });

  function showMessage(text, isError = false) {
    result.textContent = "";
    result.appendChild(h("p", { class: isError ? "wizard-error" : "qf-none", role: isError ? "alert" : null, text }));
  }

  function showQuote(found) {
    result.textContent = "";

    const quoteEl = h("blockquote", { class: "qf-quote", text: found.quote });
    const copy = h("button", { type: "button", class: "btn-secondary qf-copy", text: "Copy" });
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(found.quote);
        copy.textContent = "Copied";
        setTimeout(() => { copy.textContent = "Copy"; }, 1500);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(quoteEl);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        copy.textContent = "Press Ctrl+C or Cmd+C";
      }
    });

    const show = h("button", { type: "button", class: "btn-secondary qf-show", text: "Show in source" });
    show.addEventListener("click", () => {
      host.showInSource({ sourceId: found.source.id, pageIndex: found.page.index, start: found.start, end: found.end });
    });

    result.appendChild(h("div", { class: "qf-card" },
      h("p", { class: "qf-card-label", text: "Quote found" }),
      quoteEl,
      h("p", { class: "qf-where" },
        h("span", { class: "qf-source-name", text: found.source.name }),
        h("span", { class: "qf-page", text: ` \u00B7 ${found.pageInfo.text}` })
      ),
      h("p", { class: "tool-hint qf-verified", text: "These are the exact words from your source." }),
      h("div", { class: "qf-actions" }, copy, show)
    ));
  }

  ///////////////////////////////////////////////////////////////////////////
  //  Function: refresh
  //  Inputs: None
  //  Outputs: Redraws the source filter and the hint under the box from the
  //    current list of sources, keeping the student's choice if it is still
  //    there
  ///////////////////////////////////////////////////////////////////////////
  function refresh() {
    const all = host.getAllSources();
    const ready = host.getReadySources();
    const previous = filter.value;

    filter.textContent = "";
    filter.appendChild(h("option", { value: "", text: ready.length > 1 ? "All sources" : "Your source" }));
    if (ready.length > 1) ready.forEach(s => filter.appendChild(h("option", { value: s.id, text: s.name })));
    filter.value = ready.some(s => s.id === previous) ? previous : "";
    filter.hidden = ready.length < 2;

    const notReady = all.length - ready.length;
    if (!all.length) hint.textContent = "Add a source in the Material tab first. The quote finder searches only your own sources.";
    else if (!ready.length) hint.textContent = "Your sources are still being indexed. This takes a moment; you can search as soon as one says Ready.";
    else if (notReady > 0) hint.textContent = `${notReady} ${notReady === 1 ? "source is" : "sources are"} not ready yet and will not be searched.`;
    else hint.textContent = "Describe what the quote says, not the exact words. The result is copied word for word from your source.";

    find.disabled = running || !ready.length;
  }

  function setRunning(on) {
    running = on;
    stop.hidden = !on;
    find.hidden = on;
    description.disabled = on;
    filter.disabled = on;
    if (!on) refresh();
  }

  async function run() {
    if (running) return;
    const wanted = description.value.trim();
    if (!wanted) { showMessage("Describe the quote you\u2019re looking for first.", true); return; }

    const ready = host.getReadySources();
    const chosen = filter.value ? ready.filter(s => s.id === filter.value) : ready;
    if (!chosen.length) { showMessage("Add a source in the Material tab first.", true); return; }

    const data = host.getData();
    const myToken = openToken();
    const myRun = ++runId;
    stopRequested = false;
    const gone = () => stopRequested || openToken() !== myToken;

    result.textContent = "";
    status.textContent = "Searching your sources\u2026";
    setRunning(true);

    const outcome = await findQuote({
      description: wanted,
      sources: chosen,
      loadVectors: id => data.vectors(chosen.find(s => s.id === id)),
      loadPages: id => data.pages(id),
      embedQuery: async (text) => {
        const embedded = await embedTexts({ texts: [text], kind: "query", isStale: gone, shouldStop: gone, setStatus: t => { if (myRun === runId) status.textContent = t; } });
        return embedded.ok ? { ok: true, vector: embedded.vectors[0] } : embedded;
      },
      pickQuote: (args) => pickQuote({ ...args, isStale: gone, shouldStop: gone, setStatus: t => { if (myRun === runId) status.textContent = t; } }),
      shouldStop: gone,
      setStatus: t => { if (myRun === runId) status.textContent = t; }
    });

    if (myRun !== runId) return;
    status.textContent = "";
    setRunning(false);

    if (outcome.ok) showQuote(outcome);
    else if (outcome.reason === "cancelled") result.textContent = "";
    else if (outcome.reason === "error") showMessage(outcome.message, true);
    else showMessage(NOT_FOUND_MESSAGE);
  }

  find.addEventListener("click", run);
  stop.addEventListener("click", () => { stopRequested = true; status.textContent = "Stopping\u2026"; });
  description.addEventListener("keydown", e => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); run(); }
  });

  const el = h("section", { class: "qf-card-wrap", "aria-labelledby": "qf-heading" },
    h("h4", { class: "qf-heading", id: "qf-heading", text: "Quote finder" }),
    h("label", { class: "tt-label", for: "qf-description", text: "Describe the quote you want" }),
    description,
    filter,
    hint,
    h("div", { class: "qf-buttons" }, find, stop),
    status,
    result
  );

  refresh();
  return { el, refresh };
}

export { createQuoteFinderCard };