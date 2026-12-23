///////////////////////////////////////////////////////////////////////////
// formatTab.js
//  The right sidebar's Format tab (Architecture 7.8, Build Plan 9.2 and
//  9.5): a style dropdown, the Document details form, a Format button, an
//  Undo format button, and a summary of what changed.
//
//  What the buttons do:
//    Format       finds each paragraph's role (code first; the AI only for
//                 short ambiguous lines), applies the style, and saves a
//                 "before-format" snapshot in the same Firestore commit, so
//                 Undo format always has something to return to.
//    Style menu   if the essay is already formatted, switches style on the
//                 spot: roles are stored, so no AI is needed. If it isn't
//                 formatted yet, it only chooses the style.
//    Undo format  puts back the essay as it was before the last Format (or
//                 style switch). It can be pressed again to go back further.
//
//  During the tabs stage everything here is disabled with a note, so a
//  title block can never land in the wrong tab (Architecture 7.8).
//
//  This module decides nothing about saving. The editor screen gives it a
//  host:
//    getState()          { hasDoc, stage, format: { styleId, details },
//                          html, formatted }
//    getOpenToken()      changes when another document opens
//    setStyle(id)        records the style on an unformatted document
//    setDetail(id, text) records a Document details entry
//    setEditing(bool)    false turns typing off (while the AI is asked), true turns it back on
//    flush()             saves now; resolves to true if saved
//    commit({ html, format })  saves the new text and format with a snapshot
//                        and puts the text in the editor: { ok, message }
//    undo()              { ok, message, cancelled }
//    hasUndo()           Promise<boolean>
//    analysisAllowed()   true if this document can use argument analysis
//    mountAnalysis(slot) puts the Argument analysis panel into slot
//
//  All text goes on the page as text nodes.
//
//  createFormatTab({ panel, host }) returns { render, reset }.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { FORMAT_STYLES, getRules, fieldsFor } from "./formatRules.js";
import { prepareFormat, buildAiItems, chunkAiItems, finishFormat, formatDocument, resolveRoles } from "./formatApply.js";
import { analyzeFormat } from "./api.js";

function createFormatTab({ panel, host }) {
  let running = false;
  let stopRequested = false;
  let runId = 0;
  let undoToken = null;      // the document the undo state below is for
  let undoAvailable = false;
  let inputs = {};           // detail field id -> input element
  let lastShownStyle = null;

  // ---- The controls ----
  const stageNote = h("p", { class: "cg-message fm-stage-note", text: "Combine your tabs first (Progress to Revision Stage in the left sidebar), so your title block can't end up in the wrong tab. Then come back here to format." });
  stageNote.hidden = true;

  const styleSelect = h("select", { class: "tpl-input fm-style", id: "fm-style", "aria-label": "Formatting style" },
    FORMAT_STYLES.map(s => h("option", { value: s.id, text: s.name }))
  );

  const fieldsBox = h("div", { class: "fm-fields" });
  const stateLine = h("p", { class: "tool-hint fm-state", role: "status", "aria-live": "polite" });
  const dirtyNote = h("p", { class: "tool-hint fm-details-note", text: "Details changed. Press Format to update the header or title page." });
  dirtyNote.hidden = true;

  const formatBtn = h("button", { type: "button", class: "btn-primary fm-format", text: "Format" });
  const stopBtn = h("button", { type: "button", class: "btn-secondary fm-stop", text: "Stop" });
  stopBtn.hidden = true;
  const undoBtn = h("button", { type: "button", class: "btn-secondary fm-undo", text: "Undo format" });
  const recheck = h("button", { type: "button", class: "cg-linkbutton fm-recheck", text: "Check every paragraph again" });

  const status = h("p", { class: "wizard-status cg-status", role: "status", "aria-live": "polite" });
  const problem = h("p", { class: "wizard-error cg-problem", role: "alert" });
  problem.hidden = true;
  const withoutAi = h("button", { type: "button", class: "btn-secondary fm-without-ai", text: "Format without the AI check" });
  withoutAi.hidden = true;

  // ---- The summary of what changed ----
  const resultTitle = h("p", { class: "cg-card-label", text: "What changed" });
  const resultLines = h("ul", { class: "fm-lines" });
  const resultNotes = h("ul", { class: "cg-chips fm-notes" });
  const result = h("div", { class: "cg-result fm-result", role: "region", "aria-label": "What changed" }, resultTitle, resultLines, resultNotes);
  result.hidden = true;

  const card = h("div", { class: "cg-card fm-card" },
    h("h3", { class: "cg-heading", text: "Style" }),
    styleSelect,
    h("h3", { class: "cg-heading fm-details-heading", text: "Document details" }),
    h("p", { class: "tool-hint pc-hint", text: "These fill in your header or title page. Only the fields this style uses are shown." }),
    fieldsBox,
    dirtyNote
  );

  const actions = h("div", { class: "cg-card fm-card" },
    stateLine,
    h("div", { class: "cg-buttons fm-buttons" }, formatBtn, stopBtn),
    h("div", { class: "cg-actions fm-undo-row" }, undoBtn),
    recheck,
    status,
    problem,
    h("div", { class: "cg-buttons" }, withoutAi),
    result
  );

  // Argument analysis, for a document still drafting (one that skipped the
  // outline). Once the essay reaches the revision stage it lives in the left
  // sidebar instead (Architecture 7.7).
  const analysisSlot = h("div", { class: "cg-card fm-card fm-analysis" });
  analysisSlot.hidden = true;

  panel.textContent = "";
  panel.append(
    h("p", { class: "tool-hint", text: "Format applies a style's layout: fonts, spacing, indents, headings, a header or title page, and the reference list. Your words stay yours: only layout changes, and Undo format puts everything back." }),
    stageNote,
    card,
    actions,
    analysisSlot
  );

  ///////////////////////////////////////////////////////////////////////
  //  Function: showProblem
  //  Inputs: text, { offerFallback }
  //  Outputs: Shows a problem under the buttons, with the "Format without
  //    the AI check" button when that would help
  ///////////////////////////////////////////////////////////////////////
  function showProblem(text, { offerFallback = false } = {}) {
    problem.textContent = text || "";
    problem.hidden = !text;
    withoutAi.hidden = !(text && offerFallback);
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: showResult
  //  Inputs: summary ({ lines, notes }), or null to hide the card
  ///////////////////////////////////////////////////////////////////////
  function showResult(summary) {
    resultLines.textContent = "";
    resultNotes.textContent = "";
    if (!summary) { result.hidden = true; return; }

    summary.lines.forEach(line => resultLines.appendChild(h("li", { text: line })));
    summary.notes.forEach(note => resultNotes.appendChild(h("li", { class: `cg-chip cg-chip-${note.kind === "warn" ? "warn" : "info"}`, text: note.text })));
    resultNotes.hidden = summary.notes.length === 0;
    result.hidden = false;
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: buildFields
  //  Inputs: styleId, details
  //  Outputs: Draws the Document details form for the style: only the
  //    fields it uses. The date is a date picker, and is written the way the
  //    style writes dates when the header is built.
  ///////////////////////////////////////////////////////////////////////
  function buildFields(styleId, details) {
    fieldsBox.textContent = "";
    inputs = {};

    fieldsFor(styleId).forEach(field => {
      const id = `fm-field-${field.id}`;
      const input = h("input", {
        type: field.kind === "date" ? "date" : "text",
        class: "tpl-input",
        id,
        autocomplete: "off",
        spellcheck: "false",
        maxlength: field.kind === "date" ? null : 200
      });
      const value = details[field.id] || "";
      input.value = field.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value) ? "" : value;

      input.addEventListener("input", () => {
        host.setDetail(field.id, input.value);
        if (host.getState().formatted) dirtyNote.hidden = false;
      });

      inputs[field.id] = input;
      fieldsBox.appendChild(h("div", { class: "cd-field" }, h("label", { class: "cd-label", for: id, text: field.label }), input));
    });
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: refreshUndo
  //  Outputs: Works out (once per document, then by hand after each
  //    change) whether there is anything to undo
  ///////////////////////////////////////////////////////////////////////
  async function refreshUndo(force = false) {
    const token = host.getOpenToken();
    if (!force && undoToken === token) return;
    undoToken = token;
    undoAvailable = false;
    syncButtons();
    try {
      const has = await host.hasUndo();
      if (host.getOpenToken() !== token) return;
      undoAvailable = !!has;
    } catch (err) {
      console.error("FORMAT: couldn't check for something to undo:", err);
    }
    syncButtons();
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: syncButtons
  //  Outputs: Enables or disables the controls for the stage and for a
  //    run in progress
  ///////////////////////////////////////////////////////////////////////
  function syncButtons() {
    const s = host.getState();
    const blocked = !s.hasDoc || s.stage === "tabs";

    stageNote.hidden = s.stage !== "tabs";
    styleSelect.disabled = blocked || running;
    formatBtn.disabled = blocked || running;
    undoBtn.disabled = blocked || running || !undoAvailable;
    recheck.disabled = blocked || running;
    recheck.hidden = !s.formatted;
    formatBtn.hidden = running;
    stopBtn.hidden = !running;
    formatBtn.textContent = s.formatted ? "Format again" : "Format";
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: render
  //  Outputs: Redraws the tab from the document's current state. Called when
  //    a document opens, the stage changes, or the text is replaced; never
  //    while the student is typing in a field.
  ///////////////////////////////////////////////////////////////////////
  function render() {
    const s = host.getState();
    if (!s.hasDoc) { reset(); return; }

    styleSelect.value = s.format.styleId;
    if (lastShownStyle !== s.format.styleId || !Object.keys(inputs).length) {
      buildFields(s.format.styleId, s.format.details);
      lastShownStyle = s.format.styleId;
    } else {
      fieldsFor(s.format.styleId).forEach(f => {
        const v = s.format.details[f.id] || "";
        if (inputs[f.id] && document.activeElement !== inputs[f.id]) inputs[f.id].value = f.kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(v) ? "" : v;
      });
    }

    stateLine.textContent = s.formatted
      ? `This essay is formatted as ${getRules(s.format.styleId).name}. Choosing another style restyles it at once.`
      : "This essay isn't formatted yet. Choose a style, fill in your details, and press Format.";

    syncButtons();
    refreshUndo();

    const showAnalysis = s.stage === "drafting" && host.analysisAllowed();
    analysisSlot.hidden = !showAnalysis;
    if (showAnalysis) host.mountAnalysis(analysisSlot);
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: reset
  //  Outputs: Clears the tab when a document closes
  ///////////////////////////////////////////////////////////////////////
  function reset() {
    runId++;
    running = false;
    stopRequested = false;
    undoToken = null;
    undoAvailable = false;
    lastShownStyle = null;
    inputs = {};
    fieldsBox.textContent = "";
    showResult(null);
    showProblem("");
    status.textContent = "";
    dirtyNote.hidden = true;
    stateLine.textContent = "";
    syncButtons();
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: askAi
  //  Inputs: prepared, styleId, gone() (true if the run should stop)
  //  Outputs: Promise of { ok: true, roles } (every answer merged),
  //    { cancelled: true }, or { ok: false, message }
  //  Summary: Sends the ambiguous lines in groups of up to 40. A group that
  //    fails stops the run, so the student can choose to carry on without
  //    the AI.
  ///////////////////////////////////////////////////////////////////////
  async function askAi(prepared, styleId, gone, say) {
    const groups = chunkAiItems(buildAiItems(prepared));
    const roles = {};

    for (let k = 0; k < groups.length; k++) {
      say(groups.length > 1 ? `Checking headings, part ${k + 1} of ${groups.length}\u2026` : "Checking headings\u2026");
      const reply = await analyzeFormat({ style: styleId, items: groups[k], setStatus: say, isStale: gone, shouldStop: gone });
      if (reply.cancelled) return { cancelled: true };
      if (!reply.ok) return { ok: false, message: reply.message };
      Object.assign(roles, reply.roles);
    }
    return { ok: true, roles };
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: runFormat
  //  Inputs: { redetect, skipAi }
  //  Outputs: Promise. The whole Format job (see the top of this file).
  //    Nothing is changed unless every step succeeds.
  ///////////////////////////////////////////////////////////////////////
  async function runFormat({ redetect = false, skipAi = false } = {}) {
    if (running) return;
    const start = host.getState();
    if (!start.hasDoc || start.stage === "tabs") return;

    showProblem("");
    showResult(null);
    dirtyNote.hidden = true;

    const token = host.getOpenToken();
    const myRun = ++runId;
    stopRequested = false;
    const gone = () => stopRequested || host.getOpenToken() !== token || myRun !== runId;
    const say = text => { if (myRun === runId) status.textContent = text; };

    running = true;
    syncButtons();
    host.setEditing(false);

    const finishRun = () => {
      if (myRun !== runId) return;
      running = false;
      status.textContent = "";
      host.setEditing(true);
      syncButtons();
    };

    try {
      say("Saving your work\u2026");
      const saved = await host.flush();
      if (gone()) return finishRun();
      if (!saved) {
        showProblem("Your latest changes couldn't be saved yet, so nothing was formatted. Try again once the status says Saved.");
        return finishRun();
      }

      const state = host.getState();
      const html = state.html;
      if (!html) {
        showProblem("There is no text to format yet. Write something first, then press Format.");
        return finishRun();
      }

      const styleId = state.format.styleId;
      const prepared = prepareFormat({ html, styleId, details: state.format.details, redetect });

      let ai = null;
      if (!skipAi && prepared.detected.candidates.length) {
        const asked = await askAi(prepared, styleId, gone, say);
        if (asked.cancelled) { showProblem("Stopped. Nothing was changed."); return finishRun(); }
        if (!asked.ok) {
          showProblem(`${asked.message} Nothing was changed.`, { offerFallback: true });
          return finishRun();
        }
        ai = asked.roles;
      }

      const resolved = resolveRoles(prepared.blocks, prepared.detected, ai, { fallback: true });
      const done = finishFormat(prepared, resolved);
      if (!done.ok) {
        showProblem("The formatted text didn't match yours exactly, so nothing was changed. Please try again, and tell your teacher if it keeps happening.");
        return finishRun();
      }

      if (host.getState().html !== html) {
        showProblem("Your essay changed while it was being formatted, so nothing was changed. Press Format again.");
        return finishRun();
      }

      say("Applying the style\u2026");
      const saved2 = await host.commit({ html: done.html, format: { styleId, details: state.format.details } });
      if (myRun !== runId) return;
      if (!saved2.ok) {
        showProblem(saved2.message || "Couldn't save the formatting, so nothing was changed.");
        return finishRun();
      }

      showResult(done.summary);
      undoAvailable = true;
      finishRun();
      render();
    } catch (err) {
      console.error("FORMAT: unexpected problem:", err);
      showProblem("Something went wrong, so nothing was changed. Try again.");
      finishRun();
    }
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: restyle
  //  Inputs: nextStyleId
  //  Outputs: Promise. Switches a formatted essay to another style without
  //    the AI: roles are stored on the paragraphs. If it can't be saved the
  //    old style stays chosen.
  ///////////////////////////////////////////////////////////////////////
  async function restyle(nextStyleId) {
    const state = host.getState();
    const previous = state.format.styleId;
    if (running) { styleSelect.value = previous; return; }

    running = true;
    syncButtons();
    showProblem("");
    showResult(null);
    host.setEditing(false);
    const myRun = ++runId;
    const token = host.getOpenToken();
    status.textContent = "Switching style\u2026";

    const finish = () => {
      if (myRun !== runId) return;
      running = false;
      status.textContent = "";
      host.setEditing(true);
      syncButtons();
    };

    try {
      const saved = await host.flush();
      if (!saved) {
        showProblem("Your latest changes couldn't be saved yet, so the style wasn't changed. Try again once the status says Saved.");
        styleSelect.value = previous;
        return finish();
      }

      const html = host.getState().html;
      const done = formatDocument({ html, styleId: nextStyleId, details: state.format.details });
      if (!done.ok) {
        showProblem("The restyled text didn't match yours exactly, so nothing was changed.");
        styleSelect.value = previous;
        return finish();
      }

      const committed = await host.commit({ html: done.html, format: { styleId: nextStyleId, details: state.format.details } });
      if (myRun !== runId || host.getOpenToken() !== token) return;
      if (!committed.ok) {
        showProblem(committed.message || "Couldn't save the new style, so it wasn't changed.");
        styleSelect.value = previous;
        return finish();
      }

      showResult(done.summary);
      undoAvailable = true;
      finish();
      lastShownStyle = null; // the fields differ by style
      render();
    } catch (err) {
      console.error("FORMAT: couldn't switch style:", err);
      showProblem("Something went wrong, so the style wasn't changed.");
      styleSelect.value = previous;
      finish();
    }
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: runUndo
  //  Outputs: Promise. Asks the host to put back the essay as it was
  //    before the last Format. The host asks for confirmation if the essay
  //    has been edited since.
  ///////////////////////////////////////////////////////////////////////
  async function runUndo() {
    if (running) return;
    showProblem("");
    running = true;
    syncButtons();
    status.textContent = "Undoing\u2026";

    let outcome;
    try {
      outcome = await host.undo();
    } catch (err) {
      console.error("FORMAT: undo failed:", err);
      outcome = { ok: false, message: "Something went wrong, so nothing was changed." };
    }

    running = false;
    status.textContent = "";
    syncButtons();
    if (outcome.cancelled) return;
    if (!outcome.ok) { showProblem(outcome.message); return; }

    showResult({ lines: ["Put the essay back as it was before the last format."], notes: [] });
    lastShownStyle = null;
    await refreshUndo(true);
    render();
  }

  // ---- Events ----
  styleSelect.addEventListener("change", () => {
    const next = styleSelect.value;
    if (host.getState().formatted) {
      restyle(next);
    } else {
      host.setStyle(next);
      lastShownStyle = null;
      render();
    }
  });
  formatBtn.addEventListener("click", () => runFormat());
  recheck.addEventListener("click", () => runFormat({ redetect: true }));
  withoutAi.addEventListener("click", () => runFormat({ skipAi: true }));
  undoBtn.addEventListener("click", runUndo);
  stopBtn.addEventListener("click", () => { stopRequested = true; status.textContent = "Stopping\u2026"; });

  syncButtons();
  return { render, reset };
}

export { createFormatTab };