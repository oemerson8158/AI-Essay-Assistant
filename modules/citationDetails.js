///////////////////////////////////////////////////////////////////////////
// citationDetails.js
//  The "Edit details" form of the citation generator (Architecture 7.10 card
//  A, Build Plan 8.4). Every field the formatters use can be corrected or
//  filled in by hand, and the citation updates as the student types. Fields
//  the student changes are recorded in entry.edited, so a chip such as
//  "AI-suggested author" goes away once the student has taken over that
//  field.
//
//  Authors are rows, one per author, each with Last name and First name(s)
//  boxes and an Organization checkbox, so a group author like "World Health
//  Organization" is never mistaken for a person's name.
//
//  createDetailsForm({ entry, onChange }) returns { el, rebuild }. The entry
//  is changed in place (entry.meta), then onChange() is called.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { SOURCE_TYPES, MONTHS } from "./citationFormatters.js";

let formCount = 0;

function containerLabel(type) {
  return type === "journal" ? "Journal name" : type === "news" ? "Newspaper or magazine name" : "Website name";
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function createDetailsForm({ entry, onChange }) {
  const uid = `cd${++formCount}`;
  const root = h("div", { class: "cd-form" });
  let authorRows = [];

  const changed = (field) => {
    if (field) entry.edited.add(field);
    onChange();
  };

  // One labeled field.
  function row(label, input, hint) {
    return h("div", { class: "cd-field" },
      h("label", { class: "cd-label", for: input.id, text: label }),
      input,
      hint ? h("p", { class: "cd-hint", text: hint }) : null
    );
  }

  function textInput(field, { placeholder = "", inputmode = null, maxlength = "300" } = {}) {
    const input = h("input", { type: "text", class: "tpl-input", id: `${uid}-${field}`, maxlength, placeholder, inputmode, autocomplete: "off" });
    input.value = entry.meta[field] || "";
    input.addEventListener("input", () => { entry.meta[field] = input.value; changed(field); });
    return input;
  }

  // ---- Authors ----

  function syncAuthors() {
    entry.meta.authors = authorRows
      .map(r => (r.org ? { org: r.last.trim() } : { first: r.first.trim(), last: r.last.trim() }))
      .filter(a => a.org || a.last || a.first);
    changed("authors");
  }

  function buildAuthors() {
    const wrap = h("div", { class: "cd-authors" });
    wrap.appendChild(h("p", { class: "cd-label", id: `${uid}-authors-label`, text: "Authors" }));

    authorRows.forEach((authorRow, i) => {
      const lastInput = h("input", { type: "text", class: "tpl-input", maxlength: "120", autocomplete: "off",
        "aria-label": authorRow.org ? `Author ${i + 1}: organization name` : `Author ${i + 1}: last name`,
        placeholder: authorRow.org ? "Organization name" : "Last name" });
      lastInput.value = authorRow.last;
      lastInput.addEventListener("input", () => { authorRow.last = lastInput.value; syncAuthors(); });

      const firstInput = h("input", { type: "text", class: "tpl-input", maxlength: "80", autocomplete: "off",
        "aria-label": `Author ${i + 1}: first name or names`, placeholder: "First name(s)" });
      firstInput.value = authorRow.first;
      firstInput.addEventListener("input", () => { authorRow.first = firstInput.value; syncAuthors(); });
      firstInput.hidden = authorRow.org;

      const orgBox = h("input", { type: "checkbox", id: `${uid}-org-${i}` });
      orgBox.checked = authorRow.org;
      orgBox.addEventListener("change", () => {
        authorRow.org = orgBox.checked;
        if (authorRow.org) { authorRow.last = [authorRow.first, authorRow.last].filter(Boolean).join(" "); authorRow.first = ""; }
        syncAuthors();
        renderAuthors();
      });

      const remove = h("button", { type: "button", class: "btn-secondary cd-small", "aria-label": `Remove author ${i + 1}`, text: "Remove" });
      remove.addEventListener("click", () => { authorRows.splice(i, 1); syncAuthors(); renderAuthors(); });

      wrap.appendChild(h("div", { class: "cd-author" },
        h("div", { class: "cd-author-names" }, lastInput, firstInput),
        h("div", { class: "cd-author-tools" },
          h("label", { class: "cd-check", for: orgBox.id }, orgBox, " Organization"),
          remove
        )
      ));
    });

    const add = h("button", { type: "button", class: "btn-secondary cd-small", text: "Add an author" });
    add.disabled = authorRows.length >= 20;
    add.addEventListener("click", () => {
      authorRows.push({ org: false, first: "", last: "" });
      renderAuthors();
      const inputs = root.querySelectorAll(".cd-author-names input");
      const target = inputs[inputs.length - 2];
      if (target) target.focus();
    });
    wrap.appendChild(add);
    return wrap;
  }

  let authorsHost = null;
  function renderAuthors() {
    const fresh = buildAuthors();
    if (authorsHost && authorsHost.parentNode) authorsHost.parentNode.replaceChild(fresh, authorsHost);
    authorsHost = fresh;
  }

  // ---- The whole form ----

  function build() {
    const meta = entry.meta;
    const type = meta.sourceType;
    root.textContent = "";

    authorRows = (meta.authors.length ? meta.authors : []).map(a => (a.org
      ? { org: true, first: "", last: a.org }
      : { org: false, first: a.first || "", last: a.last || "" }));

    const typeSelect = h("select", { class: "tpl-input", id: `${uid}-type` }, SOURCE_TYPES.map(t => h("option", { value: t.id, text: t.name })));
    typeSelect.value = type;
    typeSelect.addEventListener("change", () => {
      meta.sourceType = typeSelect.value;
      changed("sourceType");
      build();
    });
    root.appendChild(row("Kind of source", typeSelect));

    authorsHost = buildAuthors();
    root.appendChild(authorsHost);

    root.appendChild(row("Title", textInput("title")));
    root.appendChild(row(containerLabel(type), textInput("containerTitle", { maxlength: "150" })));
    if (type !== "journal") root.appendChild(row("Publisher (only if different from the website)", textInput("publisher", { maxlength: "150" })));

    // ---- Date ----
    const year = h("input", { type: "text", class: "tpl-input cd-year", id: `${uid}-year`, inputmode: "numeric", maxlength: "4", placeholder: "Year", autocomplete: "off", "aria-label": "Year published" });
    year.value = meta.date.year === "" ? "" : String(meta.date.year);
    const month = h("select", { class: "tpl-input cd-month", id: `${uid}-month`, "aria-label": "Month published" },
      h("option", { value: "", text: "Month" }),
      MONTHS.map((m, i) => h("option", { value: String(i + 1), text: m }))
    );
    month.value = meta.date.month === "" ? "" : String(meta.date.month);
    const day = h("input", { type: "text", class: "tpl-input cd-day", id: `${uid}-day`, inputmode: "numeric", maxlength: "2", placeholder: "Day", autocomplete: "off", "aria-label": "Day published" });
    day.value = meta.date.day === "" ? "" : String(meta.date.day);

    const dateChanged = () => {
      meta.date = { year: year.value.trim(), month: month.value ? Number(month.value) : "", day: day.value.trim() ? Number(day.value) : "" };
      changed("date");
    };
    year.addEventListener("input", dateChanged);
    month.addEventListener("change", dateChanged);
    day.addEventListener("input", dateChanged);
    if (type === "journal") {
      root.appendChild(h("div", { class: "cd-field" }, h("label", { class: "cd-label", for: year.id, text: "Year published" }), year,
        h("p", { class: "cd-hint", text: "Journal articles are cited by year." })));
    } else {
      root.appendChild(h("div", { class: "cd-field" }, h("p", { class: "cd-label", text: "Date published" }), h("div", { class: "cd-date" }, year, month, day)));
    }

    if (type === "journal") {
      root.appendChild(h("div", { class: "cd-row3" },
        row("Volume", textInput("volume", { maxlength: "20" })),
        row("Issue", textInput("issue", { maxlength: "20" })),
        row("Pages", textInput("pages", { maxlength: "30", placeholder: "e.g. 161-180" }))
      ));
      root.appendChild(row("DOI", textInput("doi", { maxlength: "200", placeholder: "e.g. 10.1002/mar.20105" })));
    }

    root.appendChild(row(type === "journal" ? "Link (optional)" : "Link", textInput("url", { maxlength: "2000", inputmode: "url" })));

    if (type !== "journal") {
      const access = h("input", { type: "date", class: "tpl-input", id: `${uid}-access` });
      const a = meta.accessDate || {};
      if (a.year && a.month && a.day) access.value = `${a.year}-${pad(a.month)}-${pad(a.day)}`;
      access.addEventListener("change", () => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(access.value);
        meta.accessDate = m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : { year: "", month: "", day: "" };
        changed("accessDate");
      });
      root.appendChild(row("Date you viewed it", access, "Used by Harvard, and by MLA and Chicago when the page has no date."));
    }
  }

  build();
  return { el: root, rebuild: build };
}

export { createDetailsForm };