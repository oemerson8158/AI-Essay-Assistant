///////////////////////////////////////////////////////////////////////////
// tabEditors.js
//  One editor per tab, so undo history, scroll, and content stay separate.
//
//  create({ container, onChange, onSelection }) returns { sync, show, getRich,
//  getHtml, hasFocus, setEditable, clear }.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { createRichText } from "./richText.js";

///////////////////////////////////////////////////////////////////////////
//  Function: createTabEditors
//  Inputs: { container, onChange(tabId), onSelection(tabId), placeholder }
//  Outputs: The controller described above
///////////////////////////////////////////////////////////////////////////
function createTabEditors({ container, onChange = () => {}, onSelection = () => {}, placeholder = "Start writing here\u2026" }) {
  const editors = new Map(); // tabId -> { el, rich }
  let editable = true;

  function remove(tabId) {
    const entry = editors.get(tabId);
    if (!entry) return;
    entry.rich.destroy();
    entry.el.remove();
    editors.delete(tabId);
  }

  return {
    sync(tabs) {
      const wanted = new Set(tabs.map(t => t.id));
      [...editors.keys()].forEach(id => { if (!wanted.has(id)) remove(id); });

      tabs.forEach(tab => {
        if (editors.has(tab.id)) return;
        const el = document.createElement("div");
        el.className = "ed-editor ed-tab-editor";
        el.setAttribute("aria-label", `Essay: ${tab.title}`);
        el.hidden = true;
        container.appendChild(el);

        const rich = createRichText(el, {
          placeholder,
          onChange: () => onChange(tab.id),
          onSelectionChange: () => onSelection(tab.id)
        });
        rich.setHtml(tab.html || "");
        rich.setEditable(editable);
        editors.set(tab.id, { el, rich });
      });
    },

    show(tabId) {
      editors.forEach((entry, id) => { entry.el.hidden = id !== tabId; });
    },

    getRich: (tabId) => (editors.has(tabId) ? editors.get(tabId).rich : null),
    getHtml: (tabId) => (editors.has(tabId) ? editors.get(tabId).rich.getHtml() : ""),

    hasFocus() {
      return [...editors.values()].some(entry => entry.rich.hasFocus());
    },

    setEditable(on) {
      editable = !!on;
      editors.forEach(entry => entry.rich.setEditable(editable));
    },

    clear() {
      [...editors.keys()].forEach(remove);
    }
  };
}

export { createTabEditors };