///////////////////////////////////////////////////////////////////////////
// parentheticalCard.js
//  Card B of the Citations tab (Architecture 7.10, Build Plan 8.5): the
//  short, in-text form of a citation. Paste a link, choose a style, and
//  optionally add a page or paragraph, and get
//    MLA      (Author Page)
//    APA      (Author, Year, p. X)
//    Harvard  (Author, Year, p. X)
//    Chicago  a short footnote, labeled as one, because Chicago
//             notes-bibliography style has no parenthetical citations.
//
//  It uses the same look-up as the citation generator, cached per link for
//  the session, so a link already looked up costs nothing, and any details
//  the student corrected in the generator are used here too. It has no form
//  of its own; the chips say what is missing, and the hint points to Edit
//  details in the generator.
//
//  createParentheticalCard({ session, host }) returns { el, reset, offerLink }.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { formatInText } from "./citationFormatters.js";
import { chipsFor } from "./citationLookup.js";
import { renderParts, renderChips, copyFormatted, createStyleSelect } from "./citationUi.js";

function createParentheticalCard({ session, host }) {
  let entry = null;
  let running = false;
  let stopRequested = false;
  let runId = 0;

  const link = h("input", { type: "text", class: "tpl-input cg-link", id: "pc-link", inputmode: "url", autocapitalize: "off", autocorrect: "off", spellcheck: "false", placeholder: "https://\u2026 or a DOI", "aria-label": "Link to your source" });
  const page = h("input", { type: "text", class: "tpl-input pc-page", id: "pc-page", maxlength: "30", autocomplete: "off", placeholder: "e.g. 45 or par. 3" });
  const style = createStyleSelect(session, "pc-style", () => refreshOutput());
  const make = h("button", { type: "button", class: "btn-primary cg-make", text: "Make In-Text Citation" });
  const stop = h("button", { type: "button", class: "btn-secondary cg-stop", text: "Stop" });
  stop.hidden = true;
  const status = h("p", { class: "wizard-status cg-status", role: "status", "aria-live": "polite" });
  const problem = h("p", { class: "wizard-error cg-problem", role: "alert" });
  problem.hidden = true;

  const label = h("p", { class: "cg-card-label" });
  const citeEl = h("p", { class: "cg-citation", tabindex: "0" });
  const chipsEl = h("ul", { class: "cg-chips" });
  const hint = h("p", { class: "tool-hint pc-hint", text: "To change the author, title, or date, use Edit details in the citation generator above, then make this citation again." });
  const copy = h("button", { type: "button", class: "btn-secondary cg-copy", text: "Copy" });
  const result = h("div", { class: "cg-result" }, label, citeEl, chipsEl, hint, h("div", { class: "cg-actions" }, copy));
  result.hidden = true;

  function showProblem(text) {
    problem.textContent = text || "";
    problem.hidden = !text;
  }

  function refreshOutput() {
    if (!entry) return;
    const styleId = session.getStyle();

    // A page that couldn't be read and has no details typed in has nothing to cite.
    const nothing = entry.blocked && !entry.meta.title && !entry.meta.authors.length;
    if (nothing) {
      label.textContent = "";
      citeEl.textContent = "";
      renderChips(chipsEl, []);
      showProblem(`${entry.message} Use the citation generator above to enter the details by hand, then make this citation again.`);
      result.hidden = true;
      return;
    }

    showProblem("");
    result.hidden = false;
    const out = formatInText(entry.meta, styleId, { page: page.value });
    label.textContent = out.label;
    renderParts(citeEl, out.parts);
    renderChips(chipsEl, chipsFor(entry, styleId).filter(c => c.kind !== "info"));
    copy.onclick = () => copyFormatted(out, copy, citeEl);
  }

  function setRunning(on) {
    running = on;
    make.hidden = on;
    stop.hidden = !on;
    link.disabled = on;
  }

  async function run() {
    if (running) return;
    showProblem("");

    const token = host.getOpenToken();
    const myRun = ++runId;
    stopRequested = false;
    const gone = () => stopRequested || host.getOpenToken() !== token;
    const say = t => { if (myRun === runId) status.textContent = t; };

    result.hidden = true;
    status.textContent = "Looking up the source\u2026";
    setRunning(true);

    const outcome = await session.lookup(link.value, { setStatus: say, isStale: gone, shouldStop: gone });

    if (myRun !== runId) return;
    status.textContent = "";
    setRunning(false);

    if (outcome.cancelled) return;
    if (!outcome.ok) { showProblem(outcome.message); return; }
    entry = outcome.entry;
    refreshOutput();
  }

  make.addEventListener("click", run);
  stop.addEventListener("click", () => { stopRequested = true; status.textContent = "Stopping\u2026"; });
  link.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); run(); } });
  page.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); run(); } });
  page.addEventListener("input", () => refreshOutput());
  session.onStyleChange(() => { style.sync(); refreshOutput(); });

  const el = h("section", { class: "cg-card", "aria-labelledby": "pc-heading" },
    h("h4", { class: "cg-heading", id: "pc-heading", text: "In-text citation" }),
    h("label", { class: "tt-label", for: "pc-link", text: "Link to your source" }),
    link,
    h("label", { class: "tt-label", for: "pc-style", text: "Style" }),
    style.el,
    h("label", { class: "tt-label", for: "pc-page", text: "Page or paragraph (optional)" }),
    page,
    h("div", { class: "cg-buttons" }, make, stop),
    status, problem,
    result
  );

  return {
    el,

    // The generator just looked up a link: offer it here if this box is empty.
    offerLink(value) {
      if (!link.value.trim() && value) link.value = value;
    },

    reset() {
      runId++;
      entry = null;
      link.value = "";
      page.value = "";
      status.textContent = "";
      showProblem("");
      result.hidden = true;
      if (running) setRunning(false);
    }
  };
}

export { createParentheticalCard };