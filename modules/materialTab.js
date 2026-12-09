///////////////////////////////////////////////////////////////////////////
// materialTab.js
//  The right sidebar's Material tab (Architecture 7.9, Build Plan 7.1, 7.4,
//  7.6): the document's source material.
//
//    Add files      .txt, .pdf, and .docx, several at once. Each file is read
//                   (extract.js), saved page by page (sourceStore.js), and
//                   then indexed for the quote finder (indexer.js).
//    Source list    collapsible, one row per source with a status chip
//                   (Reading, Waiting, Indexing N%, Ready, Index failed with
//                   Retry), Rename, and Remove. A source that arrived with a
//                   DBQ template is marked "From template".
//    Viewer         clicking a source opens it inside the tab, with Back.
//
//  Sources that are not indexed yet (a DBQ packet copied from a template, or
//  a source indexed with an older model) are indexed automatically when the
//  document opens. A source that FAILED, or whose indexing was interrupted
//  by a closed tab, is left for the student to Retry, so a persistent problem
//  can't loop. Reading files and indexing run one at a time, in order.
//
//  editorShell.js gives it a host:
//    getOpenToken()        changes whenever another document is opened, so
//                          work for the old document can stop
//    onChange(sources)     called when the list of sources or their status
//                          changes (the quote finder refreshes)
//
//  All file names and text are shown with textContent.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { confirmDialog } from "./modal.js";
import { extractFile, ExtractError, SOURCE_MAX_CHARS, approxWords } from "./extract.js";
import {
  saveExtractedSource,
  listSavedSources,
  getSource,
  renameSource,
  removeSource,
  removeIncompleteSources,
  totalSourceChars,
  DOCUMENT_SOURCE_MAX_CHARS
} from "./sourceStore.js";
import { indexSource, needsIndexing, isUsable } from "./indexer.js";
import { createSourceData } from "./sourceData.js";
import { createSourceViewer } from "./sourceViewer.js";

function createMaterialTab({ panel, host }) {
  let docId = null;
  let token = null;
  let sources = [];
  let loading = false;
  let loadError = "";
  let listOpen = true;
  let renamingId = null;
  let counter = 0;
  let queue = Promise.resolve();
  let loadSeq = 0;               // only the newest load's answer is used

  const jobs = new Map();        // sourceId -> { phase, percent, cancelled, promise }
  const failures = new Map();    // sourceId -> a message about the last failed index
  const removing = new Set();    // sourceIds being deleted
  const chipEls = new Map();     // sourceId -> its chip element (for progress updates)
  let incoming = [];             // files being read: { key, name, state, detail, message }

  const stale = () => docId === null || host.getOpenToken() !== token;
  const data = createSourceData({ getParentId: () => docId });

  // ---- Layout: the list and the viewer share the tab ----

  const listView = h("div", { class: "mt-list-view" });
  const viewerView = h("div", { class: "mt-viewer-view" });
  viewerView.hidden = true;
  panel.append(listView, viewerView);

  const viewer = createSourceViewer({
    container: viewerView,
    loadPages: sourceId => data.pages(sourceId),
    onBack: () => showList()
  });

  function showList() {
    viewer.close();
    viewerView.hidden = true;
    listView.hidden = false;
  }

  function openViewer(source, options) {
    listView.hidden = true;
    viewerView.hidden = false;
    viewer.open(source, options);
  }

  const changed = () => host.onChange(sources);

  // ---- Status ----

  function chipFor(source) {
    const job = jobs.get(source.id);
    if (job) {
      return job.phase === "indexing"
        ? { text: `Indexing ${job.percent}%`, kind: "busy" }
        : { text: "Waiting to index", kind: "busy" };
    }
    if (isUsable(source)) return { text: "Ready", kind: "ready" };
    if (source.indexStatus === "failed") return { text: "Index failed", kind: "failed", retry: true };
    if (source.indexStatus === "indexing") return { text: "Index interrupted", kind: "failed", retry: true };
    return { text: "Waiting to index", kind: "busy" };
  }

  function updateChip(sourceId) {
    const el = chipEls.get(sourceId);
    const source = sources.find(s => s.id === sourceId);
    if (!el || !source) return;
    const chip = chipFor(source);
    el.textContent = chip.text;
    el.className = `mt-chip mt-chip-${chip.kind}`;
  }

  // ---- Indexing ----

  ///////////////////////////////////////////////////////////////////////
  //  Function: enqueueIndex
  //  Inputs: source, pages (optional; read from Firestore if omitted)
  //  Outputs: Queues the source to be indexed after whatever is ahead of it
  ///////////////////////////////////////////////////////////////////////
  function enqueueIndex(source, pages = null) {
    if (jobs.has(source.id)) return;

    const job = { phase: "waiting", percent: 0, cancelled: false, promise: null };
    jobs.set(source.id, job);
    failures.delete(source.id);
    updateChip(source.id);

    job.promise = queue = queue.then(async () => {
      try {
        if (stale() || job.cancelled) { jobs.delete(source.id); return; }

        job.phase = "indexing";
        updateChip(source.id);

        let sourcePages = pages;
        if (!sourcePages) {
          try {
            sourcePages = await data.pages(source.id);
          } catch (err) {
            console.error("MATERIAL: couldn't read the source to index it:", err);
            jobs.delete(source.id);
            failures.set(source.id, "Couldn't read this source. Check your connection and try again.");
            render();
            return;
          }
        }

        const result = await indexSource({
          parentId: docId,
          sourceId: source.id,
          pages: sourcePages,
          isStale: stale,
          shouldStop: () => job.cancelled,
          onProgress: ({ done, total }) => {
            job.percent = total ? Math.min(100, Math.floor((done / total) * 100)) : 100;
            updateChip(source.id);
          }
        });

        jobs.delete(source.id);
        if (stale() || job.cancelled) return;

        if (!result.ok && result.message) failures.set(source.id, result.message);

        // Pick up the new status and chunk count, and forget any old vectors.
        data.drop(source.id);
        try {
          const fresh = await getSource("document", docId, source.id);
          if (fresh && !stale()) sources = sources.map(s => (s.id === source.id ? fresh : s));
        } catch (err) {
          console.error("MATERIAL: couldn't refresh a source after indexing:", err);
        }
        render();
        changed();
      } catch (err) {
        console.error("MATERIAL: indexing task crashed:", err);
        jobs.delete(source.id);
        if (!stale()) render();
      }
    });
  }

  function autoIndex() {
    sources.forEach(source => {
      const automatic = source.indexStatus === "pending" || (source.indexStatus === "ready" && needsIndexing(source));
      if (automatic && !jobs.has(source.id)) enqueueIndex(source);
    });
  }

  // ---- Adding files ----

  function addFiles(fileList) {
    if (docId === null) return;
    Array.from(fileList).forEach(file => {
      const item = { key: ++counter, name: file.name, state: "waiting", detail: "", message: "" };
      incoming.push(item);
      queue = queue.then(() => readOne(file, item)).catch(err => console.error("MATERIAL: reading a file crashed:", err));
    });
    render();
  }

  function failItem(item, message) {
    item.state = "error";
    item.message = message;
    if (!stale()) render();
  }

  async function readOne(file, item) {
    if (stale()) return;
    item.state = "reading";
    item.detail = "";
    render();

    let extracted;
    try {
      extracted = await extractFile(file, {
        maxChars: SOURCE_MAX_CHARS,
        onProgress: ({ done, total }) => { item.detail = `page ${done} of ${total}`; updateIncoming(item); },
        shouldStop: stale
      });
    } catch (err) {
      if (stale()) return;
      failItem(item, err instanceof ExtractError ? err.message : "Couldn't read that file. Try a different one.");
      return;
    }
    if (stale()) return;

    const used = totalSourceChars(sources);
    if (used + extracted.charCount > DOCUMENT_SOURCE_MAX_CHARS) {
      failItem(item, `Adding this would go over the limit of about ${approxWords(DOCUMENT_SOURCE_MAX_CHARS).toLocaleString()} words of source material for one document. Remove a source or add a shorter file.`);
      return;
    }

    let sourceId;
    try {
      sourceId = await saveExtractedSource("document", docId, extracted);
    } catch (err) {
      console.error("MATERIAL: couldn't save a source:", err);
      failItem(item, "Couldn't save that file. Check your connection and try again.");
      return;
    }
    if (stale()) return;

    let record = null;
    try {
      record = await getSource("document", docId, sourceId);
    } catch (err) {
      console.error("MATERIAL: couldn't read back a saved source:", err);
    }
    if (!record) { failItem(item, "That file was saved, but couldn't be shown. Reopen the document."); return; }

    incoming = incoming.filter(i => i !== item);
    sources.push(record);
    render();
    changed();
    enqueueIndex(record, extracted.pages);
  }

  function updateIncoming(item) {
    const el = listView.querySelector(`[data-incoming="${item.key}"] .mt-detail`);
    if (el) el.textContent = item.detail;
  }

  // ---- Rename and remove ----

  async function saveRename(source, value) {
    renamingId = null;
    const name = value.trim().slice(0, 200);
    if (name && name !== source.name) {
      try {
        await renameSource("document", docId, source.id, name);
        if (!stale()) sources = sources.map(s => (s.id === source.id ? { ...s, name } : s));
      } catch (err) {
        console.error("MATERIAL: couldn't rename:", err);
        failures.set(source.id, "Couldn't rename this source. Try again.");
      }
    }
    if (!stale()) { render(); changed(); }
  }

  async function removeOne(source) {
    const go = await confirmDialog({
      title: "Remove this source?",
      message: `\u201C${source.name}\u201D and its search index will be deleted from this document. Quotes you have already copied aren't affected.`,
      confirmLabel: "Remove",
      danger: true
    });
    if (!go || stale()) return;

    const job = jobs.get(source.id);
    if (job) {
      job.cancelled = true;
      await job.promise; // let indexing stop first, so it can't save vectors after the delete
    }
    if (stale()) return;

    removing.add(source.id);
    render();
    try {
      await removeSource("document", docId, source.id);
      data.drop(source.id);
      sources = sources.filter(s => s.id !== source.id);
      failures.delete(source.id);
    } catch (err) {
      console.error("MATERIAL: couldn't remove a source:", err);
      failures.set(source.id, "Couldn't remove this source. Try again.");
    }
    removing.delete(source.id);
    if (stale()) return;
    render();
    changed();
  }

  // ---- Drawing ----

  function buildRow(source) {
    const busy = removing.has(source.id);
    const chip = chipFor(source);
    const chipEl = h("span", { class: `mt-chip mt-chip-${chip.kind}`, text: chip.text });
    chipEls.set(source.id, chipEl);

    const row = h("li", { class: "mt-row" });

    // ---- Name (or the rename box) ----
    if (renamingId === source.id) {
      const input = h("input", { type: "text", class: "tpl-input mt-rename", maxlength: "200", "aria-label": "Source name" });
      input.value = source.name;
      const save = h("button", { type: "button", class: "btn-primary mt-small", text: "Save" });
      const cancel = h("button", { type: "button", class: "btn-secondary mt-small", text: "Cancel" });
      save.addEventListener("click", () => saveRename(source, input.value));
      cancel.addEventListener("click", () => { renamingId = null; render(); });
      input.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); saveRename(source, input.value); }
        if (e.key === "Escape") { renamingId = null; render(); }
      });
      row.appendChild(h("div", { class: "mt-rename-row" }, input, save, cancel));
      setTimeout(() => { if (document.body.contains(input)) { input.focus(); input.select(); } }, 0);
    } else {
      const open = h("button", { type: "button", class: "mt-name", text: source.name, title: "Open this source" });
      open.disabled = busy;
      open.addEventListener("click", () => openViewer(source));
      row.appendChild(h("div", { class: "mt-name-row" }, open));
    }

    // ---- Chip, origin, size ----
    const info = h("div", { class: "mt-info" }, chipEl);
    if (source.fromTemplate === true) info.appendChild(h("span", { class: "mt-from", text: "From template" }));
    info.appendChild(h("span", { class: "mt-size", text: source.paged
      ? `${source.pageCount} ${source.pageCount === 1 ? "page" : "pages"}`
      : "No page numbers" }));
    row.appendChild(info);

    // ---- Buttons ----
    const actions = h("div", { class: "mt-actions" });
    if (chip.retry) {
      const retry = h("button", { type: "button", class: "btn-secondary mt-small", text: "Retry" });
      retry.disabled = busy;
      retry.addEventListener("click", () => { enqueueIndex(source); render(); });
      actions.appendChild(retry);
    }
    const rename = h("button", { type: "button", class: "btn-secondary mt-small", text: "Rename" });
    const remove = h("button", { type: "button", class: "btn-secondary mt-small", text: busy ? "Removing\u2026" : "Remove" });
    rename.disabled = remove.disabled = busy;
    rename.addEventListener("click", () => { renamingId = source.id; render(); });
    remove.addEventListener("click", () => removeOne(source));
    actions.append(rename, remove);
    row.appendChild(actions);

    const problem = failures.get(source.id);
    if (problem) row.appendChild(h("p", { class: "wizard-error mt-problem", text: problem }));

    return row;
  }

  function render() {
    chipEls.clear();
    listView.textContent = "";

    if (docId === null) return;

    // ---- Add files ----
    const input = h("input", { type: "file", multiple: true, accept: ".txt,.pdf,.docx", class: "mt-file-input", "aria-label": "Add source files" });
    input.hidden = true;
    input.addEventListener("change", () => { addFiles(input.files); input.value = ""; });
    const add = h("button", { type: "button", class: "btn-primary mt-add", text: "Add source files" });
    add.addEventListener("click", () => input.click());

    listView.append(
      h("p", { class: "tool-hint", text: "Add the articles, readings, or documents you are writing about. The quote finder in the Citations tab searches them." }),
      add,
      input,
      h("p", { class: "tool-hint mt-note", text: "Only the text of a file is read (.txt, .pdf, .docx). Images, maps, and cartoons are not extracted." })
    );

    if (loading) { listView.appendChild(h("p", { class: "tool-hint", text: "Loading your sources\u2026" })); return; }
    if (loadError) { listView.appendChild(h("p", { class: "wizard-error", text: loadError })); return; }

    // ---- Files being read ----
    if (incoming.length) {
      const reading = h("ul", { class: "mt-incoming" });
      incoming.forEach(item => {
        const li = h("li", { class: "mt-incoming-row", "data-incoming": String(item.key) });
        li.appendChild(h("span", { class: "mt-incoming-name", text: item.name }));
        if (item.state === "error") {
          const dismiss = h("button", { type: "button", class: "btn-secondary mt-small", text: "Dismiss" });
          dismiss.addEventListener("click", () => { incoming = incoming.filter(i => i !== item); render(); });
          li.append(h("p", { class: "wizard-error mt-problem", text: item.message }), dismiss);
        } else {
          li.appendChild(h("span", { class: "mt-chip mt-chip-busy" },
            item.state === "reading" ? "Reading " : "Waiting ",
            h("span", { class: "mt-detail", text: item.detail })
          ));
        }
        reading.appendChild(li);
      });
      listView.appendChild(reading);
    }

    // ---- The list of sources ----
    const toggle = h("button", { type: "button", class: "mt-toggle", "aria-expanded": String(listOpen), "aria-controls": "mt-source-list" },
      h("span", { "aria-hidden": "true", text: listOpen ? "\u25BE " : "\u25B8 " }),
      `Your sources (${sources.length})`
    );
    toggle.addEventListener("click", () => { listOpen = !listOpen; render(); });
    listView.appendChild(toggle);

    const list = h("ul", { class: "mt-sources", id: "mt-source-list" });
    list.hidden = !listOpen;
    if (!sources.length) {
      list.appendChild(h("li", { class: "tool-hint", text: "No sources yet." }));
    } else {
      sources.forEach(source => list.appendChild(buildRow(source)));
    }
    listView.appendChild(list);

    if (sources.length) {
      const used = totalSourceChars(sources);
      listView.appendChild(h("p", { class: "tool-hint mt-note", text: `About ${approxWords(used).toLocaleString()} of ${approxWords(DOCUMENT_SOURCE_MAX_CHARS).toLocaleString()} words of source material used.` }));
    }
    listView.appendChild(h("p", { class: "tool-hint mt-note", text: "On a narrow screen the viewer covers the editor. Widen the window, or turn your iPad sideways, to see both at once." }));
  }

  // ---- Loading ----

  // sweep: remove half-saved sources left by a closed tab. Only done when a
  // document is opened, never on a reload, because a reload can happen while
  // a template's packet or an upload is still being written.
  async function load({ sweep }) {
    loading = true;
    loadError = "";
    render();
    const myDoc = docId;
    const mySeq = ++loadSeq;
    const outdated = () => stale() || docId !== myDoc || mySeq !== loadSeq;

    try {
      if (sweep) await removeIncompleteSources("document", myDoc);
      const list = await listSavedSources("document", myDoc);
      if (outdated()) return;
      sources = list;
    } catch (err) {
      console.error("MATERIAL: couldn't load sources:", err);
      if (outdated()) return;
      loadError = "Couldn't load your sources. Check your connection and reopen the document.";
    }

    loading = false;
    render();
    changed();
    autoIndex();
  }

  function reset() {
    jobs.forEach(job => { job.cancelled = true; });
    jobs.clear();
    failures.clear();
    removing.clear();
    sources = [];
    incoming = [];
    renamingId = null;
    loadError = "";
    queue = Promise.resolve();
    data.clear();
    showList();
  }

  return {
    ///////////////////////////////////////////////////////////////////////
    //  Function: open
    //  Inputs: newDocId
    //  Outputs: Loads that document's sources (and indexes any that need it)
    ///////////////////////////////////////////////////////////////////////
    open(newDocId) {
      reset();
      docId = newDocId;
      token = host.getOpenToken();
      load({ sweep: true });
    },

    close() {
      docId = null;
      token = null;
      reset();
      render();
    },

    // Read the list again (a template with a packet was added or removed).
    reload() {
      if (docId === null) return;
      jobs.forEach(job => { job.cancelled = true; });
      jobs.clear();
      queue = Promise.resolve();
      data.clear();
      showList();
      load({ sweep: false });
    },

    ///////////////////////////////////////////////////////////////////////
    //  Function: showInSource
    //  Inputs: { sourceId, pageIndex, start, end }
    //  Outputs: true if the source was found and opened in the viewer, with
    //    the words from start to end marked on that page
    ///////////////////////////////////////////////////////////////////////
    showInSource({ sourceId, pageIndex, start, end }) {
      const source = sources.find(s => s.id === sourceId);
      if (!source) return false;
      openViewer(source, { pageIndex, highlight: { start, end } });
      return true;
    },

    getSources: () => sources,
    getReadySources: () => sources.filter(isUsable),
    getData: () => data
  };
}

export { createMaterialTab };