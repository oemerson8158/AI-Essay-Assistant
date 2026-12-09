///////////////////////////////////////////////////////////////////////////
// citationsTab.js
//  The right sidebar's Citations tab (Architecture 7.10): a stack of tool
//  cards. Phase 7 provides card C, the quote finder. Phase 8 adds the
//  citation generator (A) and the parenthetical citation card (B) above it:
//  add them to `cards` in createCitationsTab, and have each return its own
//  `el` (and, if it needs it, a `refresh`).
//
//  createCitationsTab({ panel, host }) returns { refresh }, which tells the
//  cards the document's sources changed. The host is the quote finder's (see
//  quoteFinder.js).
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { createQuoteFinderCard } from "./quoteFinder.js";

function createCitationsTab({ panel, host }) {
  const quoteFinder = createQuoteFinderCard({ host });
  const cards = [quoteFinder];

  panel.textContent = "";
  panel.appendChild(h("p", { class: "tool-hint", text: "Tools for finding and citing your sources. The citation generator is added in a later phase." }));
  cards.forEach(card => panel.appendChild(card.el));

  return {
    refresh() {
      cards.forEach(card => { if (card.refresh) card.refresh(); });
    }
  };
}

export { createCitationsTab };