///////////////////////////////////////////////////////////////////////////
// outlineTab.js
//  The right sidebar's Outline tab (Architecture 7.4).
//
//    No template   an "Add Template" button that opens a list of the
//                  student's templates; choosing one copies it into the
//                  document (one template per document).
//    A template    an accordion of sections. Each header shows "(Section N)",
//                  the name, and progress ("3 of 5 filled"). Each field shows
//                  its label, its prompt as gray hint text, and an
//                  auto-growing box. Optional fields are marked.
//    Apply to Document creates the tabs (stage "drafting" only).
//
//  The tab knows nothing about Firebase or the editors: editorShell.js gives
//  it a host with these functions:
//    getDoc()                  { stage, template, outlineAnswers }
//    listTemplates()           Promise of the student's templates
//    importTemplate(id)        Promise of { ok, message }
//    removeTemplate()          Promise of { ok, message }
//    setAnswer(sectionId, fieldId, text)
//    applyToDocument()         Promise
//    confirm({ title, message, confirmLabel, danger })  Promise<boolean>
//
//  All student text enters the page through textContent or value.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { openModal, closeModal } from "./modal.js";
import { sectionMarker } from "./templateOps.js";
import { filledCount, MAX_ANSWER_CHARS } from "./tabsModel.js";

///////////////////////////////////////////////////////////////////////////
//  Function: createOutlineTab
//  Inputs: { panel (the tab's element), host }
//  Outputs: { render, setBusy }
///////////////////////////////////////////////////////////////////////////
function createOutlineTab({ panel, host }) {
  const openIds = new Set();   // sections left expanded, kept across re-draws
  let message = "";            // a problem or note shown at the top
  let busy = false;

  function say(text) {
    message = text || "";
    render();
  }

  function growBox(box) {
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight + 2, 400)}px`;
  }

  // ---- Choosing a template ----

  async function chooseTemplate() {
    const list = h("div", { class: "ol-picker" }, h("p", { class: "tool-hint", text: "Loading your templates\u2026" }));
    openModal("Add a template", list, [{ label: "Cancel", className: "btn-secondary", onClick: () => closeModal() }]);

    let templates;
    try {
      templates = await host.listTemplates();
    } catch (err) {
      console.error("OUTLINE: couldn't list templates:", err);
      list.textContent = "";
      list.appendChild(h("p", { class: "wizard-error", text: "Couldn't load your templates. Try again in a moment." }));
      return;
    }

    list.textContent = "";
    if (!templates.length) {
      list.appendChild(h("p", { class: "tool-hint", text: "You don't have any templates yet. Make one from the Templates list on the Home screen, then come back." }));
      return;
    }

    templates.forEach(t => {
      const sectionCount = Array.isArray(t.sections) ? t.sections.length : 0;
      const btn = h("button", { type: "button", class: "ol-picker-item" },
        h("span", { class: "ol-picker-title", text: t.title || "Untitled template" }),
        h("span", { class: "ol-picker-meta", text: `${sectionCount} ${sectionCount === 1 ? "section" : "sections"}${t.hasPacket ? " \u00B7 includes a document packet" : ""}` })
      );
      btn.addEventListener("click", () => { closeModal(); useTemplate(t); });
      list.appendChild(btn);
    });
  }

  async function useTemplate(t) {
    const replacing = !!host.getDoc().template;
    const ok = await host.confirm({
      title: replacing ? "Replace the template?" : "Use this template?",
      message: replacing
        ? `Your outline answers may be lost, because each template has its own fields. A document can have only one template. Replace it with \u201C${t.title || "Untitled template"}\u201D?`
        : `\u201C${t.title || "Untitled template"}\u201D will be copied into this document. A document can have only one template.`,
      confirmLabel: replacing ? "Replace" : "Use template",
      danger: replacing
    });
    if (!ok) return;

    busy = true;
    say("Adding the template\u2026");
    if (replacing) {
      const removed = await host.removeTemplate();
      if (!removed.ok) { busy = false; say(removed.message); return; }
    }
    const result = await host.importTemplate(t.id);
    busy = false;
    say(result.ok ? "" : result.message);
  }

  async function removeTemplate() {
    const ok = await host.confirm({
      title: "Remove the template?",
      message: "The outline and your answers in it will be removed from this document. Text you have written in the editor is not affected.",
      confirmLabel: "Remove",
      danger: true
    });
    if (!ok) return;
    busy = true;
    say("Removing\u2026");
    const result = await host.removeTemplate();
    busy = false;
    say(result.ok ? "" : result.message);
  }

  // ---- Drawing ----

  function buildSection(section, index, doc) {
    const answers = doc.outlineAnswers;
    const progress = h("span", { class: "ol-progress" });
    const setProgress = () => {
      const { filled, total } = filledCount(section, host.getDoc().outlineAnswers);
      progress.textContent = `${filled} of ${total} filled`;
    };
    setProgress();

    const bodyId = `ol-body-${section.id}`;
    const open = openIds.has(section.id);

    const head = h("button", {
      type: "button",
      class: "ol-head",
      "aria-expanded": String(open),
      "aria-controls": bodyId
    },
      h("span", { class: "ol-caret", "aria-hidden": "true", text: open ? "\u25BE" : "\u25B8" }),
      h("span", { class: "ol-head-text" },
        h("span", { class: "ol-marker", text: sectionMarker(index) }),
        h("span", { class: "ol-name", text: ` ${section.name}` })
      ),
      progress
    );

    const body = h("div", { class: "ol-body", id: bodyId });
    body.hidden = !open;

    if (section.purpose) body.appendChild(h("p", { class: "ol-purpose", text: section.purpose }));

    section.fields.forEach(field => {
      const inputId = `ol-in-${field.id}`;
      const box = h("textarea", {
        class: "tpl-textarea ol-box",
        id: inputId,
        rows: "2",
        maxlength: String(MAX_ANSWER_CHARS),
        spellcheck: "true"
      });
      box.value = (answers[section.id] && answers[section.id][field.id]) || "";
      box.addEventListener("input", () => {
        growBox(box);
        host.setAnswer(section.id, field.id, box.value);
        setProgress();
      });

      body.appendChild(h("div", { class: "ol-field" },
        h("label", { class: "ol-label", for: inputId },
          field.label,
          field.optional ? h("span", { class: "ol-optional", text: " (optional)" }) : null
        ),
        field.prompt ? h("p", { class: "ol-hint", text: field.prompt }) : null,
        box
      ));
    });

    head.addEventListener("click", () => {
      const nowOpen = body.hidden;
      body.hidden = !nowOpen;
      head.setAttribute("aria-expanded", String(nowOpen));
      head.querySelector(".ol-caret").textContent = nowOpen ? "\u25BE" : "\u25B8";
      if (nowOpen) { openIds.add(section.id); body.querySelectorAll(".ol-box").forEach(growBox); }
      else openIds.delete(section.id);
    });

    return h("div", { class: "ol-section" }, head, body);
  }

  function render() {
    const doc = host.getDoc();
    panel.textContent = "";

    if (message) panel.appendChild(h("p", { class: "ol-message", role: "status", text: message }));

    if (!doc.template) {
      panel.appendChild(h("p", { class: "tool-hint", text: "Plan your essay here. Add a template to get an outline of sections to fill in." }));
      if (doc.stage === "drafting") {
        const add = h("button", { type: "button", class: "btn-primary", text: "Add Template" });
        add.disabled = busy;
        add.addEventListener("click", chooseTemplate);
        panel.appendChild(add);
      }
      return;
    }

    // ---- Header: the template's name and its controls ----
    const header = h("div", { class: "ol-header" },
      h("span", { class: "ol-template-name", text: doc.template.title || "Template" })
    );
    if (doc.stage === "drafting") {
      const replace = h("button", { type: "button", class: "btn-secondary ol-small", text: "Replace" });
      const remove = h("button", { type: "button", class: "btn-secondary ol-small", text: "Remove" });
      replace.disabled = remove.disabled = busy;
      replace.addEventListener("click", chooseTemplate);
      remove.addEventListener("click", removeTemplate);
      header.append(replace, remove);
    }
    panel.appendChild(header);

    if (doc.stage === "tabs") {
      panel.appendChild(h("p", { class: "tool-hint", text: "Your tabs are in the left sidebar. Changes you make to your answers here show up in each tab's \u201CPoints to cover\u201D." }));
    } else if (doc.stage === "revision") {
      panel.appendChild(h("p", { class: "tool-hint", text: "You are in the revision stage. Your outline is here for reference." }));
    }

    doc.template.sections.forEach((section, i) => panel.appendChild(buildSection(section, i, doc)));

    if (doc.stage === "drafting") {
      const apply = h("button", { type: "button", class: "btn-primary ol-apply", text: "Apply to Document" });
      apply.disabled = busy;
      apply.addEventListener("click", async () => {
        busy = true;
        apply.disabled = true;
        try { await host.applyToDocument(); } finally { busy = false; render(); }
      });
      panel.appendChild(h("p", { class: "tool-hint ol-apply-note", text: "Apply to Document makes one tab for each section, so you can write the essay one part at a time." }));
      panel.appendChild(apply);
    }

    panel.querySelectorAll(".ol-body:not([hidden]) .ol-box").forEach(growBox);
  }

  return { render, setBusy: (b) => { busy = !!b; } };
}

export { createOutlineTab };