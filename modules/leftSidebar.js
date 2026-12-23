///////////////////////////////////////////////////////////////////////////
// leftSidebar.js
//  The left sidebar's contents (Architecture 6.6, 7.5, 7.7). What it shows
//  follows the document's stage:
//
//    drafting   nothing yet (the document has no tabs)
//    tabs       the tab list (icon, title, active highlight) with Progress
//               to Revision Stage at the bottom. Selecting a tab shows that
//               tab's view: Back, Purpose, Points to cover, Add Transition
//               (hidden on the last tab), and Add Directly From Outline.
//    revision   a Return to tabs button, and (Phase 10) argument analysis
//
//  Guidelines are built by code from what the student already typed in the
//  outline, so they cost no AI budget. Student text enters the page only
//  through textContent.
//
//  editorShell.js gives it a host:
//    getDoc()        { stage, template, tabs, activeTabId, outlineAnswers }
//    getDocId()
//    selectTab(id)   make that tab the one being typed in
//    getTabText(id)  the tab's plain text
//    insertFromOutline(id, lines)
//    progressToRevision(), returnToTabs()
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { createTransitionTool } from "./transitionTool.js";
import { categoryAllowsArgumentAnalysis } from "./defaultTemplates.js";
import { DRAFT_ID, sectionPoints, firstAnswer, lastSentence } from "./tabsModel.js";

function createLeftSidebar({ container, host }) {
  let view = "list";           // "list" or "tab" (tabs stage only)
  let busy = false;
  const tools = new Map();     // tab id -> its transition tool, kept while the document is open
  let pointsEl = null;         // the "Points to cover" list, redrawn on its own
  let outlineBtn = null;
  let transitionPanel = null;

  const sectionOf = (doc, tab) => (doc.template ? doc.template.sections.find(s => s.id === tab.sectionId) || null : null);

  function helpRow(label) {
    return h("div", { class: "ls-help-row" },
      h("span", { class: "ls-help-label", text: label }),
      h("button", {
        type: "button",
        class: "help-btn",
        "data-help": "sidebar",
        title: "How this sidebar works",
        "aria-label": "How the left sidebar works",
        "aria-haspopup": "dialog",
        "aria-expanded": "false",
        text: "?"
      })
    );
  }

  function wrapAsync(btn, fn) {
    btn.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      render();
      try { await fn(); } finally { busy = false; render(); }
    });
  }

  // ---- Tab list ----

  function renderList(doc) {
    container.appendChild(helpRow("Tabs"));
    container.appendChild(h("p", { class: "tool-hint ls-hint", text: "Each tab is its own place to write. Pick one to see its guidelines." }));

    const list = h("div", { class: "ls-tabs", role: "list" });
    doc.tabs.forEach(tab => {
      const active = tab.id === doc.activeTabId;
      const btn = h("button", {
        type: "button",
        class: `ls-tab${active ? " ls-tab-active" : ""}`,
        role: "listitem",
        "aria-current": active ? "true" : null
      },
        h("span", { class: "ls-tab-icon", "aria-hidden": "true", text: "\u00B6" }),
        h("span", { class: "ls-tab-title", text: tab.title })
      );
      btn.addEventListener("click", () => { host.selectTab(tab.id); view = "tab"; render(); });
      list.appendChild(btn);
    });
    container.appendChild(list);

    const progress = h("button", { type: "button", class: "btn-primary ls-progress", text: "Progress to Revision Stage" });
    progress.disabled = busy;
    wrapAsync(progress, () => host.progressToRevision());
    container.appendChild(h("p", { class: "tool-hint ls-hint", text: "When every part is written, Progress to Revision Stage combines the tabs into one document. You can come back to the tabs afterward." }));
    container.appendChild(progress);
  }

  // ---- A tab's view ----

  function renderPoints(doc, tab) {
    if (!pointsEl) return;
    pointsEl.textContent = "";
    const section = sectionOf(doc, tab);
    const points = sectionPoints(section, doc.outlineAnswers);

    if (!points.length) {
      pointsEl.appendChild(h("p", { class: "tool-hint", text: "You haven't filled in this section's outline yet. Add your points in the Outline tab and they will appear here." }));
    } else {
      const ol = h("ol", { class: "ls-points" });
      points.forEach(p => ol.appendChild(h("li", {},
        h("span", { class: "ls-point-label", text: p.label }),
        h("span", { class: "ls-point-text", text: p.text })
      )));
      pointsEl.appendChild(ol);
    }
    if (outlineBtn) outlineBtn.disabled = busy || points.length === 0;
  }

  function renderTabView(doc) {
    const tab = doc.tabs.find(t => t.id === doc.activeTabId);
    if (!tab) { view = "list"; renderList(doc); return; }

    const back = h("button", { type: "button", class: "btn-secondary ls-back", text: "\u2190 Back" });
    back.addEventListener("click", () => { view = "list"; render(); });
    container.append(back, helpRow(tab.title));

    if (tab.sectionId === DRAFT_ID) {
      container.appendChild(h("p", { class: "tool-hint", text: "This tab holds the text you had written before you applied the outline. Move what you want into the other tabs, or leave it here: when you progress to revision, you choose where it goes." }));
      return;
    }

    const section = sectionOf(doc, tab);
    if (!section) {
      container.appendChild(h("p", { class: "tool-hint", text: "This tab's section is no longer in the template, so it has no guidelines." }));
      return;
    }

    if (section.purpose) {
      container.append(h("h4", { class: "ls-heading", text: "Purpose" }), h("p", { class: "ls-purpose", text: section.purpose }));
    }

    container.appendChild(h("h4", { class: "ls-heading", text: "Points to cover" }));
    pointsEl = h("div", { class: "ls-points-wrap" });
    container.appendChild(pointsEl);

    // ---- Add Transition: hidden on the last tab ----
    const isLast = doc.tabs[doc.tabs.length - 1].id === tab.id;
    const actions = h("div", { class: "ls-actions" });

    if (!isLast) {
      const toggle = h("button", { type: "button", class: "btn-secondary ls-action", "aria-expanded": "false", text: "Add Transition" });
      transitionPanel = h("div", { class: "ls-transition" });
      transitionPanel.hidden = true;

      const docId = host.getDocId();
      const tabId = tab.id;
      if (!tools.has(tabId)) {
        tools.set(tabId, createTransitionTool({
          prefill: () => {
            const d = host.getDoc();
            const i = d.tabs.findIndex(t => t.id === tabId);
            const next = d.tabs.slice(i + 1).find(t => t.sectionId !== DRAFT_ID);
            const nextSection = next ? sectionOf(d, next) : null;
            return { from: lastSentence(host.getTabText(tabId)), to: firstAnswer(nextSection, d.outlineAnswers) };
          },
          isStale: () => host.getDocId() !== docId
        }));
      }
      const tool = tools.get(tabId);
      transitionPanel.appendChild(tool.el);

      toggle.addEventListener("click", () => {
        const opening = transitionPanel.hidden;
        transitionPanel.hidden = !opening;
        toggle.setAttribute("aria-expanded", String(opening));
        if (opening) tool.refreshPrefill();
      });
      actions.append(toggle, transitionPanel);
    }

    outlineBtn = h("button", { type: "button", class: "btn-secondary ls-action", text: "Add Directly From Outline" });
    outlineBtn.addEventListener("click", () => {
      const d = host.getDoc();
      const s = sectionOf(d, tab);
      host.insertFromOutline(tab.id, sectionPoints(s, d.outlineAnswers).map(p => p.text));
    });
    actions.appendChild(outlineBtn);
    actions.appendChild(h("p", { class: "tool-hint ls-hint", text: "Add Directly From Outline puts your own outline answers into the tab, one paragraph each, at the cursor." }));
    container.appendChild(actions);

    renderPoints(doc, tab);
  }

  // ---- Revision ----

  function renderRevision(doc) {
    container.appendChild(helpRow("Revision"));
    container.appendChild(h("p", { class: "tool-hint", text: "Your tabs are combined into one document. Edit it in the editor." }));

    const category = doc.template ? doc.template.category : "argumentative";
    if (categoryAllowsArgumentAnalysis(category)) {
      // The panel (argumentAnalysis.js) is one long-lived element that moves
      // into this slot each time the sidebar is drawn.
      const slot = h("div", { class: "ls-analysis" });
      container.appendChild(slot);
      host.mountAnalysis(slot);
    }

    const back = h("button", { type: "button", class: "btn-secondary ls-return", text: "Return to tabs" });
    back.disabled = busy;
    wrapAsync(back, () => host.returnToTabs());
    container.append(
      h("p", { class: "tool-hint ls-hint", text: "Return to tabs restores the tabs as they were before you progressed. Edits made since will be lost." }),
      back
    );
  }

  ///////////////////////////////////////////////////////////////////////////
  //  Function: render
  //  Inputs: None
  //  Outputs: Redraws the sidebar for the document's current stage
  ///////////////////////////////////////////////////////////////////////////
  function render() {
    const doc = host.getDoc();
    container.textContent = "";
    pointsEl = outlineBtn = transitionPanel = null;

    if (doc.stage === "tabs" && doc.tabs.length) {
      if (view === "tab") renderTabView(doc);
      else renderList(doc);
    } else if (doc.stage === "revision") {
      renderRevision(doc);
    } else {
      container.appendChild(h("p", { class: "tool-hint ed-left-empty", text: "Nothing here yet. After you add a template and press Apply to Document, this sidebar fills with a tab for each section of your outline." }));
    }
  }

  return {
    render,

    // Redraw just the "Points to cover" list (an outline answer changed).
    refreshPoints() {
      const doc = host.getDoc();
      if (doc.stage !== "tabs" || view !== "tab" || !pointsEl) return;
      const tab = doc.tabs.find(t => t.id === doc.activeTabId);
      if (tab) renderPoints(doc, tab);
    },

    // Forget the transition tools and go back to the list (a document opened, or the stage changed).
    reset() {
      view = "list";
      busy = false;
      tools.clear();
    },

    showList() { view = "list"; render(); },
    showTab() { view = "tab"; render(); }
  };
}

export { createLeftSidebar };