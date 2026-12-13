///////////////////////////////////////////////////////////////////////////
// citationGenerator.js
//  Card A of the Citations tab (Architecture 7.10, Build Plan 8.4): paste a
//  link (or a DOI), pick a style, and get the full citation for the Works
//  Cited, Reference list, or Bibliography.
//
//  The look-up (citationLookup.js) finds the facts; the formatting is code
//  (citationFormatters.js). Under the citation are chips that say what was
//  not found or was only suggested by the AI, a Copy button, and Edit
//  details, a form where every field can be corrected. If the page can't be
//  read at all (a site that blocks programs, a PDF link), an empty form
//  opens so the student can fill it in by hand.
//
//  Changing the style re-formats instantly: no new look-up, no AI.
//
//  createCitationGeneratorCard({ session, host }) returns { el, reset }.
//  host.getOpenToken() changes when another document is opened, so a
//  look-up for the old document is dropped.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { formatReference, styleNotes } from "./citationFormatters.js";
import { chipsFor } from "./citationLookup.js";
import { renderParts, renderChips, copyFormatted, createStyleSelect } from "./citationUi.js";
import { createDetailsForm } from "./citationDetails.js";

function createCitationGeneratorCard({ session, host }) {
  let entry = null;
  let running = false;
  let stopRequested = false;
  let runId = 0;
  let detailsOpen = false;
  let form = null;

  const link = h("input", { type: "text", class: "tpl-input cg-link", id: "cg-link", inputmode: "url", autocapitalize: "off", autocorrect: "off", spellcheck: "false", placeholder: "https://\u2026 or a DOI", "aria-label": "Link to your source" });
  const style = createStyleSelect(session, "cg-style", () => refreshOutput());
  const make = h("button", { type: "button", class: "btn-primary cg-make", text: "Make Citation" });
  const stop = h("button", { type: "button", class: "btn-secondary cg-stop", text: "Stop" });
  stop.hidden = true;
  const byHand = h("button", { type: "button", class: "cg-linkbutton", text: "No link? Enter the details by hand" });
  const status = h("p", { class: "wizard-status cg-status", role: "status", "aria-live": "polite" });
  const problem = h("p", { class: "wizard-error cg-problem", role: "alert" });
  problem.hidden = true;

  // ---- The result area ----
  const message = h("p", { class: "cg-message" });
  const citeEl = h("p", { class: "cg-citation cg-hanging", tabindex: "0" });
  const chipsEl = h("ul", { class: "cg-chips" });
  const notesEl = h("ul", { class: "cg-notes" });
  const copy = h("button", { type: "button", class: "btn-secondary cg-copy", text: "Copy" });
  const edit = h("button", { type: "button", class: "btn-secondary cg-edit", "aria-expanded": "false", text: "Edit details" });
  const detailsHost = h("div", { class: "cg-details" });
  detailsHost.hidden = true;
  const result = h("div", { class: "cg-result" },
    message, h("p", { class: "cg-card-label", text: "Reference list entry" }), citeEl, chipsEl, notesEl,
    h("div", { class: "cg-actions" }, copy, edit), detailsHost
  );
  result.hidden = true;

  function showProblem(text) {
    problem.textContent = text || "";
    problem.hidden = !text;
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: refreshOutput
  //  Outputs: Redraws the citation, the chips, and the style reminders from
  //    the entry's current details and the chosen style
  ///////////////////////////////////////////////////////////////////////
  function refreshOutput() {
    if (!entry) return;
    const styleId = session.getStyle();
    const out = formatReference(entry.meta, styleId);
    renderParts(citeEl, out.parts);
    renderChips(chipsEl, chipsFor(entry, styleId));

    notesEl.textContent = "";
    styleNotes(entry.meta, styleId).forEach(n => notesEl.appendChild(h("li", { text: n })));
    notesEl.hidden = !notesEl.childNodes.length;

    copy.onclick = () => copyFormatted(out, copy, citeEl);
  }

  function setDetailsOpen(open) {
    detailsOpen = open;
    detailsHost.hidden = !open;
    edit.setAttribute("aria-expanded", String(open));
    edit.textContent = open ? "Hide details" : "Edit details";
    if (open && entry) {
      detailsHost.textContent = "";
      form = createDetailsForm({ entry, onChange: refreshOutput });
      detailsHost.appendChild(form.el);
    }
  }

  function showEntry(next, { openForm = false } = {}) {
    entry = next;
    result.hidden = false;
    message.textContent = entry.message || "";
    message.hidden = !entry.message;
    refreshOutput();
    setDetailsOpen(openForm || entry.blocked);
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

    // A link already looked up this session is answered at once.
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
    showEntry(outcome.entry);
  }

  make.addEventListener("click", run);
  stop.addEventListener("click", () => { stopRequested = true; status.textContent = "Stopping\u2026"; });
  link.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); run(); } });

  byHand.addEventListener("click", () => {
    showProblem("");
    const typed = link.value.trim();
    const e = session.manual(/^https?:\/\//i.test(typed) ? typed : "");
    showEntry(e, { openForm: true });
    const firstInput = detailsHost.querySelector("input");
    if (firstInput) firstInput.focus();
  });

  edit.addEventListener("click", () => setDetailsOpen(!detailsOpen));
  session.onStyleChange(() => { style.sync(); refreshOutput(); });

  const el = h("section", { class: "cg-card", "aria-labelledby": "cg-heading" },
    h("h4", { class: "cg-heading", id: "cg-heading", text: "Citation generator" }),
    h("label", { class: "tt-label", for: "cg-link", text: "Link to your source" }),
    link,
    h("label", { class: "tt-label", for: "cg-style", text: "Style" }),
    style.el,
    h("div", { class: "cg-buttons" }, make, stop),
    status, problem,
    byHand,
    result
  );

  return {
    el,
    // A document was closed or another opened: clear what is on screen. The
    // session's cache of looked-up sources is kept.
    reset() {
      runId++;
      entry = null;
      link.value = "";
      status.textContent = "";
      showProblem("");
      result.hidden = true;
      setDetailsOpen(false);
      if (running) setRunning(false);
    }
  };
}

export { createCitationGeneratorCard };