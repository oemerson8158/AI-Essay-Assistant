///////////////////////////////////////////////////////////////////////////
// transitionTool.js
//  The Add Transition tool in a tab's sidebar view (Architecture 7.6).
//
//  Inputs: "the idea you're transitioning from" (prefilled with the last
//  sentence of the tab), "the idea you're transitioning to" (prefilled with
//  the first answer of the next section's outline), and a dropdown of the
//  five methods with an info button that shows the method's definition and
//  an example. Suggest Transition asks the worker and shows a card with the
//  suggestion, a note on how it uses the method, and a reminder to rewrite
//  it in the student's own voice. The card has Copy and deliberately no
//  Insert button: the student writes the transition.
//
//  createTransitionTool({ prefill(), isStale() }) returns { el, refreshPrefill }.
//  prefill() gives { from, to }. isStale() is true if the document or tab
//  the request was for has gone.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { TRANSITION_METHODS, getTransitionMethod } from "./transitionMethods.js";
import { suggestTransition } from "./api.js";

const MAX_IDEA_CHARS = 800;

function createTransitionTool({ prefill, isStale = () => false }) {
  let touchedFrom = false;   // the student edited the box, so don't overwrite it
  let touchedTo = false;
  let running = false;
  let runId = 0;

  const fromBox = h("textarea", { class: "tpl-textarea tt-box", id: "tt-from", rows: "3", maxlength: String(MAX_IDEA_CHARS) });
  const toBox = h("textarea", { class: "tpl-textarea tt-box", id: "tt-to", rows: "3", maxlength: String(MAX_IDEA_CHARS) });
  fromBox.addEventListener("input", () => { touchedFrom = true; });
  toBox.addEventListener("input", () => { touchedTo = true; });

  const select = h("select", { class: "tpl-input tt-select", id: "tt-method", "aria-label": "Transition method" },
    TRANSITION_METHODS.map(m => h("option", { value: m.id, text: m.name }))
  );

  const infoBtn = h("button", { type: "button", class: "tt-info-btn", "aria-expanded": "false", "aria-controls": "tt-info", "aria-label": "About this method", title: "About this method", text: "i" });
  const info = h("div", { class: "tt-info", id: "tt-info", role: "note" });
  info.hidden = true;

  function renderInfo() {
    const m = getTransitionMethod(select.value);
    info.textContent = "";
    if (!m) return;
    info.append(
      h("p", { class: "tt-info-def", text: m.definition }),
      h("p", { class: "tt-info-label", text: "How it works" }),
      h("p", { class: "tt-info-how", text: m.howItWorks }),
      h("p", { class: "tt-info-label", text: "Example" }),
      h("p", { class: "tt-info-example", text: m.example })
    );
  }
  select.addEventListener("change", renderInfo);
  infoBtn.addEventListener("click", () => {
    info.hidden = !info.hidden;
    infoBtn.setAttribute("aria-expanded", String(!info.hidden));
  });
  renderInfo();

  const suggestBtn = h("button", { type: "button", class: "btn-primary tt-suggest", text: "Suggest Transition" });
  const status = h("p", { class: "wizard-status tt-status", role: "status", "aria-live": "polite" });
  const result = h("div", { class: "tt-result" });

  function showError(text) {
    result.textContent = "";
    result.appendChild(h("p", { class: "wizard-error", text }));
  }

  function showSuggestion({ suggestion, explanation }) {
    result.textContent = "";

    const text = h("p", { class: "tt-suggestion", text: suggestion });
    const copy = h("button", { type: "button", class: "btn-secondary tt-copy", text: "Copy" });
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(suggestion);
        copy.textContent = "Copied";
        setTimeout(() => { copy.textContent = "Copy"; }, 1500);
      } catch {
        // No clipboard access: select the text so the student can copy it.
        const range = document.createRange();
        range.selectNodeContents(text);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        copy.textContent = "Press Ctrl+C or Cmd+C";
      }
    });

    result.append(
      h("div", { class: "tt-card" },
        h("p", { class: "tt-card-label", text: "Example transition" }),
        text,
        h("p", { class: "tt-explanation", text: explanation }),
        h("p", { class: "tt-reminder", text: "This is an example, not your essay. Rewrite it in your own voice before using it." }),
        h("div", { class: "tt-card-actions" }, copy)
      )
    );
  }

  suggestBtn.addEventListener("click", async () => {
    if (running) return;
    const fromIdea = fromBox.value.trim();
    const toIdea = toBox.value.trim();
    if (!fromIdea || !toIdea) {
      showError("Fill in both ideas first, then try again.");
      return;
    }

    running = true;
    const myRun = ++runId;
    suggestBtn.disabled = true;
    result.textContent = "";
    status.textContent = "Thinking\u2026";

    const outcome = await suggestTransition({
      fromIdea,
      toIdea,
      methodId: select.value,
      setStatus: (t) => { if (myRun === runId) status.textContent = t; },
      isStale,
      shouldStop: () => isStale()
    });

    running = false;
    suggestBtn.disabled = false;
    if (myRun !== runId) return;
    status.textContent = "";

    if (outcome.cancelled) return;
    if (!outcome.ok) { showError(outcome.message); return; }
    showSuggestion(outcome);
  });

  ///////////////////////////////////////////////////////////////////////////
  //  Function: refreshPrefill
  //  Inputs: { force } — overwrite boxes the student has edited
  //  Outputs: Fills the two boxes from prefill(), except any the student has
  //    typed in
  ///////////////////////////////////////////////////////////////////////////
  function refreshPrefill({ force = false } = {}) {
    const { from, to } = prefill();
    if (force || !touchedFrom) { fromBox.value = from || ""; if (force) touchedFrom = false; }
    if (force || !touchedTo) { toBox.value = to || ""; if (force) touchedTo = false; }
  }
  refreshPrefill();

  const el = h("div", { class: "tt" },
    h("label", { class: "tt-label", for: "tt-from", text: "The idea you\u2019re transitioning from" }),
    fromBox,
    h("label", { class: "tt-label", for: "tt-to", text: "The idea you\u2019re transitioning to" }),
    toBox,
    h("label", { class: "tt-label", for: "tt-method", text: "Method" }),
    h("div", { class: "tt-method-row" }, select, infoBtn),
    info,
    suggestBtn,
    status,
    result
  );

  return { el, refreshPrefill };
}

export { createTransitionTool };