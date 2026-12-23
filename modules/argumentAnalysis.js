///////////////////////////////////////////////////////////////////////////
// argumentAnalysis.js
//  The Argument analysis panel (Architecture 7.7, Build Plan 10.2, 10.3,
//  10.5): the Analyze My Argument button, sectioned progress with Stop, the
//  findings list with Resolve, Dismiss and Restore, the automatic checks,
//  the self-questions each finding offers, and the run history.
//
//  Where it appears: in the left sidebar once the essay is in the revision
//  stage, and in the Format tab for a document that never went through the
//  outline (still drafting). One panel exists per open document; attach(slot)
//  moves it into whichever place is showing it. It is hidden for narrative
//  and lab-report documents.
//
//  How a run goes:
//    1. the essay is cut into sections of about 6,500 characters
//    2. each section goes to /argument/map, one request at a time through the
//       shared queue (rate-limit waits show a countdown). Stop keeps what has
//       been read, and "Check the rest" carries on.
//    3. every map goes to /argument/critique, with the earlier findings
//    4. each finding's snippet is checked against the essay (a snippet that
//       isn't there is removed), the findings are merged with earlier runs
//       (resolved and dismissed ones never return), and the run is saved
//  The AI is asked questions about the argument and is never shown how to
//  fix it; the self-questions point toward a fix without giving one.
//
//  Student text enters the page only through textContent.
//
//  host (from editorShell.js):
//    getState()        { hasDoc, docId, stage, category, styleId, formatted }
//    getEssay()        splitEssay of the live editor
//    getOpenToken()    changes when another document opens
//    highlight({ snippet, p }) -> boolean   scroll to and mark a passage
//    clearHighlight()
//    refreshHighlight()   redraw the highlight after an edit
//    openFormatTab()
//
//  createArgumentAnalysis({ host }) returns
//    { attach(slot), render(), reset(), essayChanged(), markTextChanged() }
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { splitIntoSections, mapArgumentSection, critiqueArgument } from "./api.js";
import { createAnalysisRecord, updateAnalysisRecord, listAnalyses } from "./firebase.js";
import { categoryAllowsArgumentAnalysis } from "./defaultTemplates.js";
import {
  SECTION_CHARS, MAX_ESSAY_CHARS, verifyFindings, mergeRun, previousForRequest,
  fitMapsToBudget, setFindingStatus, findSnippet
} from "./argumentModel.js";
import { runLocalChecks } from "./argumentChecks.js";

const MIN_ESSAY_CHARS = 200;
const EDIT_DEBOUNCE_MS = 700;
const EMPTY_MESSAGE = "No significant issues found. No essay is flawless, but nothing here needs urgent attention.";

const KIND_LABELS = { logic: "Logic", evidence: "Evidence", consistency: "Consistency", fallacy: "Fallacy", citation: "Citation", format: "Format" };

function createArgumentAnalysis({ host }) {
  // ---- State for the open document ----
  let findings = [];             // every AI finding, all statuses (the latest run's list)
  let dismissedAuto = new Set(); // ids of automatic checks the student dismissed
  let runs = [];                 // [{ id, runNumber, createdAt, counts }] newest first
  let latestRunId = null;
  let localRecordId = null;
  let runNumber = 0;
  let lastRunInfo = null;        // { added, stillOpen, autoResolved, suppressed, blanked, complete }

  let loadedToken = null;
  let loadFailed = false;
  let loading = false;

  let resume = null;             // a stopped or failed run that can be carried on
  let running = false;
  let stopRequested = false;
  let runId = 0;
  let expanded = new Set();      // finding ids whose cards are open
  let changedIds = new Set();    // findings whose snippet no longer exists in the essay
  let renderSignature = "";
  let debounceTimer = null;

  // ---- The panel's parts ----
  const root = h("section", { class: "arg-panel", "aria-label": "Argument analysis" });

  const intro = h("p", { class: "tool-hint arg-intro", text: "Looks for problems that weaken your argument and asks questions about them. It never rewrites your essay: the fixing is yours." });
  const analyzeBtn = h("button", { type: "button", class: "btn-primary arg-analyze", text: "Analyze My Argument" });
  const stopBtn = h("button", { type: "button", class: "btn-secondary arg-stop", text: "Stop" });
  stopBtn.hidden = true;
  const resumeBtn = h("button", { type: "button", class: "btn-secondary arg-resume", text: "Check the rest" });
  resumeBtn.hidden = true;
  const status = h("p", { class: "wizard-status cg-status arg-status", role: "status", "aria-live": "polite" });
  const problem = h("p", { class: "wizard-error cg-problem arg-problem", role: "alert" });
  problem.hidden = true;
  const summary = h("p", { class: "tool-hint arg-summary" });
  const listBox = h("div", { class: "arg-list" });
  const settledBox = h("div", { class: "arg-settled" });
  const historyBox = h("div", { class: "arg-history" });

  root.append(
    h("h4", { class: "ls-heading arg-heading", text: "Argument analysis" }),
    intro,
    h("div", { class: "cg-buttons arg-buttons" }, analyzeBtn, stopBtn, resumeBtn),
    status,
    problem,
    summary,
    listBox,
    settledBox,
    historyBox
  );

  ///////////////////////////////////////////////////////////////////////
  //  Function: allowed
  //  Outputs: true if this document may use argument analysis: it has
  //    reached a stage where the essay is one piece (drafting or revision),
  //    and it isn't a personal narrative or a lab report
  ///////////////////////////////////////////////////////////////////////
  function allowed() {
    const s = host.getState();
    return s.hasDoc && (s.stage === "drafting" || s.stage === "revision") && categoryAllowsArgumentAnalysis(s.category);
  }

  function showProblem(text) {
    problem.textContent = text || "";
    problem.hidden = !text;
  }

  const formatWhen = stamp => {
    try {
      const date = stamp && typeof stamp.toDate === "function" ? stamp.toDate() : (stamp && stamp.seconds ? new Date(stamp.seconds * 1000) : null);
      return date ? date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "just now";
    } catch {
      return "";
    }
  };

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  ///////////////////////////////////////////////////////////////////////
  //  Function: ensureLoaded
  //  Outputs: Promise<boolean>. Loads the document's earlier analyses once
  //    (the latest run's findings, the run history, and which automatic
  //    checks were dismissed). false if they couldn't be read.
  ///////////////////////////////////////////////////////////////////////
  async function ensureLoaded() {
    const token = host.getOpenToken();
    const state = host.getState();
    if (loadedToken === token && !loadFailed) return true;
    if (!state.docId) return false;
    if (loading) return false;

    loading = true;
    loadFailed = false;
    status.textContent = "Loading earlier results\u2026";
    try {
      const records = await listAnalyses(state.docId, 20);
      if (host.getOpenToken() !== token) return false;

      const ai = records.filter(r => r.kind !== "local");
      const local = records.find(r => r.kind === "local");

      runs = ai.map(r => ({ id: r.id, runNumber: r.runNumber || 0, createdAt: r.createdAt, findings: Array.isArray(r.findings) ? r.findings : [] }));
      const latest = ai[0];
      findings = latest && Array.isArray(latest.findings) ? latest.findings.map(cleanStoredFinding).filter(Boolean) : [];
      latestRunId = latest ? latest.id : null;
      runNumber = latest ? (latest.runNumber || ai.length) : 0;
      lastRunInfo = null;

      localRecordId = local ? local.id : null;
      dismissedAuto = new Set(local && Array.isArray(local.dismissedAuto) ? local.dismissedAuto.filter(x => typeof x === "string") : []);

      loadedToken = token;
      return true;
    } catch (err) {
      console.error("ARGUMENT: couldn't load earlier analyses:", err && err.code);
      loadFailed = true;
      return false;
    } finally {
      loading = false;
      status.textContent = "";
    }
  }

  // A finding read back from storage, made safe to show.
  function cleanStoredFinding(f) {
    if (!f || typeof f !== "object" || typeof f.id !== "string" || typeof f.title !== "string") return null;
    return {
      id: f.id,
      source: "ai",
      kind: typeof f.kind === "string" ? f.kind : "logic",
      title: String(f.title).slice(0, 200),
      explanation: typeof f.explanation === "string" ? f.explanation.slice(0, 800) : "",
      p: Number.isInteger(f.p) ? f.p : -1,
      snippet: typeof f.snippet === "string" ? f.snippet.slice(0, 400) : "",
      questions: Array.isArray(f.questions) ? f.questions.filter(q => typeof q === "string").slice(0, 3) : [],
      status: ["open", "resolved", "dismissed"].includes(f.status) ? f.status : "open",
      ...(f.resolvedBy ? { resolvedBy: String(f.resolvedBy) } : {})
    };
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: persistFindings
  //  Outputs: Saves the current findings into the latest run's record
  ///////////////////////////////////////////////////////////////////////
  async function persistFindings() {
    const state = host.getState();
    if (!state.docId || !latestRunId) return;
    try {
      await updateAnalysisRecord(state.docId, latestRunId, { findings });
    } catch (err) {
      console.error("ARGUMENT: couldn't save a status change:", err && err.code);
      showProblem("Couldn't save that change. It will be lost if you leave. Check your connection.");
    }
  }

  async function persistDismissedAuto() {
    const state = host.getState();
    if (!state.docId) return;
    const data = { kind: "local", dismissedAuto: [...dismissedAuto].slice(0, 100) };
    try {
      if (localRecordId) await updateAnalysisRecord(state.docId, localRecordId, data);
      else localRecordId = await createAnalysisRecord(state.docId, data);
    } catch (err) {
      console.error("ARGUMENT: couldn't save dismissed checks:", err && err.code);
      showProblem("Couldn't save that change. It will be lost if you leave. Check your connection.");
    }
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: changeStatus
  //  Inputs: id, next ("open", "resolved", "dismissed")
  //  Outputs: Updates one finding (an AI finding, or an automatic check),
  //    redraws, and saves
  ///////////////////////////////////////////////////////////////////////
  function changeStatus(id, next) {
    showProblem("");
    if (id.startsWith("auto:")) {
      if (next === "dismissed") dismissedAuto.add(id);
      else dismissedAuto.delete(id);
      render();
      persistDismissedAuto();
      return;
    }
    findings = setFindingStatus(findings, id, next);
    render();
    persistFindings();
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: saveRun
  //  Inputs: record (the run's fields)
  //  Outputs: Promise<boolean>. Saves a new analysis record and remembers it
  //    as the latest.
  ///////////////////////////////////////////////////////////////////////
  async function saveRun(record) {
    const state = host.getState();
    try {
      const id = await createAnalysisRecord(state.docId, { kind: "ai", ...record });
      latestRunId = id;
      runs = [{ id, runNumber: record.runNumber, createdAt: null, findings: record.findings }, ...runs];
      return true;
    } catch (err) {
      console.error("ARGUMENT: couldn't save the run:", err && err.code);
      return false;
    }
  }

  // A short signature of the essay, to tell whether a stopped run can be continued.
  function essaySignature(essay) {
    return `${essay.body.length}:${essay.bodyChars}:${essay.body.map(b => b.text.length).join(",")}`;
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: run
  //  Inputs: { carryOn } true to continue a stopped run ("Check the rest")
  //  Outputs: Promise. The whole analysis (see the top of this file).
  //    Nothing is shown as a finding until it has been checked against the
  //    essay.
  ///////////////////////////////////////////////////////////////////////
  async function run({ carryOn = false } = {}) {
    if (running || !allowed()) return;

    showProblem("");
    const token = host.getOpenToken();
    const myRun = ++runId;
    stopRequested = false;
    const gone = () => stopRequested || host.getOpenToken() !== token || myRun !== runId;
    const say = text => { if (myRun === runId) status.textContent = text; };

    running = true;
    syncButtons();

    const finish = () => {
      if (myRun !== runId) return;
      running = false;
      status.textContent = "";
      syncButtons();
      render();
    };

    try {
      if (!(await ensureLoaded())) {
        if (host.getOpenToken() === token) showProblem("Couldn't load your earlier results, so the analysis is paused to avoid repeating old findings. Check your connection and try again.");
        return finish();
      }

      const essay = host.getEssay();
      const state = host.getState();

      if (essay.bodyChars < MIN_ESSAY_CHARS) { showProblem("There isn't enough text to analyze yet. Write a little more, then try again."); return finish(); }
      if (essay.bodyChars > MAX_ESSAY_CHARS) { showProblem("This essay is longer than about 6,500 words, which is too long to analyze at once. Try analyzing it in parts, by copying a section into a new document."); return finish(); }

      // Reuse a stopped run only if the essay hasn't changed since.
      const signature = essaySignature(essay);
      if (carryOn && resume && resume.signature !== signature) {
        resume = null;
        showProblem("Your essay changed since the last check, so the analysis starts again.");
      }
      if (!carryOn) resume = null;

      let job = resume;
      if (!job) {
        const sections = splitIntoSections(essay.body.map(b => ({ text: b.text })), SECTION_CHARS);
        job = { signature, sections, maps: [], next: 0, mapsDone: false };
      }
      resume = job;

      // ---- Pass 1: map each section ----
      while (job.next < job.sections.length) {
        const section = job.sections[job.next];
        const label = job.sections.length > 1 ? `Reading section ${job.next + 1} of ${job.sections.length}\u2026` : "Reading your essay\u2026";
        say(label);

        const mapped = await mapArgumentSection({ paragraphs: section.paragraphs, startIndex: section.startIndex, label, setStatus: say, isStale: gone, shouldStop: gone });
        if (mapped.cancelled) {
          showProblem(`Stopped after ${job.next} of ${job.sections.length} section${job.sections.length === 1 ? "" : "s"}. Press Check the rest to carry on.`);
          return finish();
        }
        if (!mapped.ok) {
          showProblem(`${mapped.message} ${job.next} of ${job.sections.length} sections were read. Press Check the rest to try again.`);
          return finish();
        }
        job.maps.push(...mapped.items);
        job.next++;
      }
      job.mapsDone = true;

      // ---- Pass 2: critique ----
      const fit = fitMapsToBudget(job.maps);
      if (!fit) {
        resume = null;
        showProblem("This essay's argument is too complex to analyze in one step. Try analyzing it in parts.");
        return finish();
      }

      say("Analyzing your argument\u2026");
      const critique = await critiqueArgument({
        style: state.styleId,
        paragraphCount: essay.body.length,
        maps: fit.items,
        previous: previousForRequest(findings),
        repeat: runNumber >= 1,
        label: "Analyzing your argument\u2026",
        setStatus: say,
        isStale: gone,
        shouldStop: gone
      });
      if (critique.cancelled) {
        showProblem("Stopped before the analysis finished. Press Check the rest to carry on.");
        return finish();
      }
      if (!critique.ok) {
        showProblem(`${critique.message} Your essay was read, so Check the rest will only repeat the last step.`);
        return finish();
      }
      if (host.getOpenToken() !== token) return;

      // ---- Verify, merge, save ----
      const verified = verifyFindings(critique.findings, host.getEssay());
      const merged = mergeRun(findings, verified.findings, { complete: true });
      findings = merged.findings;
      runNumber += 1;
      lastRunInfo = { ...merged, blanked: verified.blanked, dropped: verified.dropped, complete: true };
      resume = null;
      expanded = new Set(verified.findings.map(f => f.id).slice(0, 2));

      const saved = await saveRun({
        runNumber,
        style: state.styleId,
        complete: true,
        essayChars: essay.bodyChars,
        paragraphCount: essay.body.length,
        sections: job.sections.length,
        findings,
        counts: { added: merged.added, stillOpen: merged.stillOpen, autoResolved: merged.autoResolved, suppressed: merged.suppressed }
      });
      if (!saved && host.getOpenToken() === token) {
        showProblem("The analysis is shown below, but it couldn't be saved. It will be lost if you leave. Check your connection.");
      }
      finish();
    } catch (err) {
      console.error("ARGUMENT: unexpected problem:", err);
      showProblem("Something went wrong, so the analysis didn't finish. Try again.");
      finish();
    }
  }

  function syncButtons() {
    const ok = allowed();
    analyzeBtn.hidden = running;
    stopBtn.hidden = !running;
    analyzeBtn.disabled = !ok || running;
    resumeBtn.hidden = running || !resume;
    resumeBtn.disabled = !ok;
  }

  // ---------------------------------------------------------------- drawing

  function chip(text, cls) {
    return h("span", { class: `cg-chip ${cls}`, text });
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: card
  //  Inputs: f (a finding), isChanged, view ("open" or "settled")
  //  Outputs: The element for one finding
  ///////////////////////////////////////////////////////////////////////
  function card(f, isChanged, view) {
    const isAuto = f.source === "auto";
    const open = expanded.has(f.id);

    const chips = h("span", { class: "arg-chips" },
      chip(KIND_LABELS[f.kind] || "Finding", `arg-kind arg-kind-${f.kind}`),
      isAuto ? chip("Automatic check", "cg-chip-info") : null,
      isChanged ? chip("Text changed", "cg-chip-warn") : null,
      f.resolvedBy === "rerun" ? chip("No longer found", "cg-chip-info") : null
    );

    const header = h("button", {
      type: "button",
      class: "arg-card-head",
      "aria-expanded": String(open),
      "aria-label": `${f.title}. ${open ? "Hide details" : "Show details"}`
    }, chips, h("span", { class: "arg-title", text: f.title }));

    const body = h("div", { class: "arg-card-body" });
    body.hidden = !open;
    body.appendChild(h("p", { class: "arg-expl", text: f.explanation }));

    if (f.snippet) {
      body.appendChild(h("p", { class: "arg-snippet-label", text: "From your essay:" }));
      body.appendChild(h("blockquote", { class: "arg-snippet", text: f.snippet }));
    }
    if (isChanged) {
      body.appendChild(h("p", { class: "tool-hint arg-changed-note", text: "This passage has changed since the analysis, so it can't be highlighted. Run the analysis again to refresh it." }));
    }
    if (f.questions && f.questions.length) {
      body.appendChild(h("p", { class: "arg-snippet-label", text: "Ask yourself:" }));
      body.appendChild(h("ul", { class: "arg-questions" }, f.questions.map(q => h("li", { text: q }))));
    }

    const actions = h("div", { class: "arg-actions" });
    const canShow = !isChanged && (f.snippet || f.p >= 0);
    if (canShow) {
      const show = h("button", { type: "button", class: "btn-secondary arg-act", text: "Show in essay" });
      show.addEventListener("click", () => showInEssay(f));
      actions.appendChild(show);
    }
    if (f.action === "format") {
      const go = h("button", { type: "button", class: "btn-secondary arg-act", text: "Open the Format tab" });
      go.addEventListener("click", () => host.openFormatTab());
      actions.appendChild(go);
    }
    if (view === "open") {
      if (!isAuto) {
        const resolve = h("button", { type: "button", class: "btn-secondary arg-act", text: "Resolve" });
        resolve.addEventListener("click", () => changeStatus(f.id, "resolved"));
        actions.appendChild(resolve);
      }
      const dismiss = h("button", { type: "button", class: "btn-secondary arg-act", text: "Dismiss" });
      dismiss.addEventListener("click", () => changeStatus(f.id, "dismissed"));
      actions.appendChild(dismiss);
    } else {
      const restore = h("button", { type: "button", class: "btn-secondary arg-act", text: "Restore" });
      restore.addEventListener("click", () => changeStatus(f.id, "open"));
      actions.appendChild(restore);
    }
    body.appendChild(actions);

    header.addEventListener("click", () => {
      const nowOpen = body.hidden;
      body.hidden = !nowOpen;
      header.setAttribute("aria-expanded", String(nowOpen));
      if (nowOpen) { expanded.add(f.id); if (canShow) showInEssay(f); } else expanded.delete(f.id);
    });

    return h("article", { class: `arg-card arg-card-${f.source}${isChanged ? " arg-card-changed" : ""}` }, header, body);
  }

  function showInEssay(f) {
    showProblem("");
    const found = host.highlight({ snippet: f.snippet, p: f.p });
    if (!found) {
      changedIds.add(f.id);
      render();
    }
  }

  function detailsList(title, items, view, isChangedFn) {
    if (!items.length) return null;
    const box = h("details", { class: "arg-details" }, h("summary", { text: `${title} (${items.length})` }));
    items.forEach(f => box.appendChild(card(f, isChangedFn(f), view)));
    return box;
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: computeChanged
  //  Inputs: essay, list
  //  Outputs: A Set of ids of findings whose snippet can no longer be found
  //    in the essay
  ///////////////////////////////////////////////////////////////////////
  function computeChanged(essay, list) {
    const out = new Set();
    list.forEach(f => {
      if (f.snippet && !findSnippet(essay, f.snippet, f.p >= 0 ? f.p : null)) out.add(f.id);
    });
    return out;
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: render
  //  Outputs: Redraws the panel from its state
  ///////////////////////////////////////////////////////////////////////
  function render() {
    if (!root.isConnected) return;
    const ok = allowed();
    root.hidden = !ok;
    syncButtons();
    if (!ok) return;

    const state = host.getState();
    const essay = host.getEssay();
    const auto = runLocalChecks(essay, { styleId: state.styleId, formatted: state.formatted });
    const autoOpen = auto.filter(f => !dismissedAuto.has(f.id));
    const autoDismissed = auto.filter(f => dismissedAuto.has(f.id));

    changedIds = computeChanged(essay, [...findings, ...auto]);
    const isChanged = f => changedIds.has(f.id);

    const aiOpen = findings.filter(f => f.status === "open");
    const resolved = findings.filter(f => f.status === "resolved");
    const dismissed = [...findings.filter(f => f.status === "dismissed"), ...autoDismissed];

    // ---- Summary line ----
    if (!runNumber) {
      summary.textContent = "No analysis yet. The automatic checks below need no AI and update as you write.";
    } else {
      const parts = [`Run ${runNumber}`, `${plural(aiOpen.length, "open finding")}`];
      if (resolved.length) parts.push(`${resolved.length} resolved`);
      if (findings.filter(f => f.status === "dismissed").length) parts.push(`${findings.filter(f => f.status === "dismissed").length} dismissed`);
      summary.textContent = parts.join(" \u00b7 ");
    }

    // ---- The open list ----
    listBox.textContent = "";

    if (lastRunInfo && lastRunInfo.complete) {
      const bits = [];
      if (lastRunInfo.added) bits.push(`${lastRunInfo.added} new`);
      if (lastRunInfo.autoResolved) bits.push(`${lastRunInfo.autoResolved} no longer found`);
      if (lastRunInfo.blanked) bits.push(`${plural(lastRunInfo.blanked, "passage")} couldn't be matched, so ${lastRunInfo.blanked === 1 ? "that finding points" : "those findings point"} at the paragraph only`);
      if (bits.length && runNumber > 1) listBox.appendChild(h("p", { class: "tool-hint arg-delta", text: `Since the last run: ${bits.join(", ")}.` }));
    }

    if (runNumber && !aiOpen.length && !(lastRunInfo && !lastRunInfo.complete)) {
      listBox.appendChild(h("p", { class: "arg-empty", text: EMPTY_MESSAGE }));
    }

    aiOpen.forEach(f => listBox.appendChild(card(f, isChanged(f), "open")));

    if (autoOpen.length) {
      listBox.appendChild(h("h5", { class: "arg-subheading", text: "Automatic checks" }));
      autoOpen.forEach(f => listBox.appendChild(card(f, isChanged(f), "open")));
    }

    // ---- Settled and history ----
    settledBox.textContent = "";
    const resolvedBox = detailsList("Resolved", resolved, "settled", isChanged);
    const dismissedBox = detailsList("Dismissed", dismissed, "settled", isChanged);
    if (resolvedBox) settledBox.appendChild(resolvedBox);
    if (dismissedBox) settledBox.appendChild(dismissedBox);

    historyBox.textContent = "";
    if (runs.length) {
      const box = h("details", { class: "arg-details" }, h("summary", { text: `Run history (${runs.length})` }));
      const list = h("ul", { class: "arg-runs" });
      runs.forEach((r, i) => {
        const list2 = i === 0 ? findings : r.findings;
        const c = s => list2.filter(f => f.status === s).length;
        list.appendChild(h("li", { text: `Run ${r.runNumber}${i === 0 ? " (latest)" : ""} \u00b7 ${formatWhen(r.createdAt)} \u00b7 ${plural(list2.length, "finding")}${i === 0 ? ` (${c("open")} open, ${c("resolved")} resolved, ${c("dismissed")} dismissed)` : ""}` }));
      });
      box.appendChild(list);
      historyBox.appendChild(box);
    }

    renderSignature = signature(auto);
  }

  function signature(auto) {
    return [auto.map(f => f.id).join(","), [...changedIds].sort().join(","), [...dismissedAuto].sort().join(",")].join("|");
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: essayChanged
  //  Outputs: Called when the student edits. After a short pause, redraws
  //    only if something shown has changed (an automatic check appeared or
  //    cleared, or a finding's passage was edited), so typing is never
  //    interrupted, and keeps any highlight on the right words.
  ///////////////////////////////////////////////////////////////////////
  function essayChanged() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (running || !allowed() || !root.isConnected) return;
      host.refreshHighlight();

      const state = host.getState();
      const essay = host.getEssay();
      const auto = runLocalChecks(essay, { styleId: state.styleId, formatted: state.formatted });
      const nextChanged = computeChanged(essay, [...findings, ...auto]);
      const next = [auto.map(f => f.id).join(","), [...nextChanged].sort().join(","), [...dismissedAuto].sort().join(",")].join("|");
      if (next !== renderSignature) render();
    }, EDIT_DEBOUNCE_MS);
  }

  ///////////////////////////////////////////////////////////////////////
  //  Function: reset
  //  Outputs: Forgets everything about the open document (another document
  //    opened, or this one closed)
  ///////////////////////////////////////////////////////////////////////
  function reset() {
    runId++;
    running = false;
    stopRequested = false;
    clearTimeout(debounceTimer);
    findings = [];
    dismissedAuto = new Set();
    runs = [];
    latestRunId = null;
    localRecordId = null;
    runNumber = 0;
    lastRunInfo = null;
    loadedToken = null;
    loadFailed = false;
    loading = false;
    resume = null;
    expanded = new Set();
    changedIds = new Set();
    renderSignature = "";
    status.textContent = "";
    showProblem("");
    host.clearHighlight();
    listBox.textContent = "";
    settledBox.textContent = "";
    historyBox.textContent = "";
    summary.textContent = "";
    syncButtons();
  }

  analyzeBtn.addEventListener("click", () => run());
  resumeBtn.addEventListener("click", () => run({ carryOn: true }));
  stopBtn.addEventListener("click", () => { stopRequested = true; status.textContent = "Stopping\u2026"; });

  return {
    // Put the panel into a slot (the left sidebar or the Format tab) and draw it.
    attach(slot) {
      slot.appendChild(root);
      render();
      ensureLoaded().then(loaded => { if (loaded) render(); });
    },
    render,
    reset,
    essayChanged,
    // A highlight found its passage gone (an edit removed it).
    markTextChanged() { render(); }
  };
}

export { createArgumentAnalysis };