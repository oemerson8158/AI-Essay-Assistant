///////////////////////////////////////////////////////////////////////////
// citationsTab.js
//  The right sidebar's Citations tab (Architecture 7.10): a stack of three
//  tool cards.
//    A  Citation generator    a link becomes a full citation (Phase 8)
//    B  In-text citation      the same link becomes a parenthetical citation
//                             or, for Chicago, a short footnote (Phase 8)
//    C  Quote finder          a description becomes a verified quote from
//                             the student's own sources (Phase 7)
//
//  The cards share one session (citationLookup.js): the style the student
//  last chose, and a cache of looked-up sources, so a link is looked up once
//  however many cards and styles use it.
//
//  createCitationsTab({ panel, host }) returns { refresh, reset }. refresh()
//  tells the quote finder the document's sources changed; reset() clears the
//  cards when a document closes. The host is the quote finder's (see
//  quoteFinder.js), which also supplies getOpenToken.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { createQuoteFinderCard } from "./quoteFinder.js";
import { createCitationSession } from "./citationLookup.js";
import { createCitationGeneratorCard } from "./citationGenerator.js";
import { createParentheticalCard } from "./parentheticalCard.js";

function createCitationsTab({ panel, host }) {
  const session = createCitationSession();
  const generator = createCitationGeneratorCard({ session, host });
  const parenthetical = createParentheticalCard({ session, host });
  const quoteFinder = createQuoteFinderCard({ host });

  // The second card offers the link the first one just used.
  const originalLookup = session.lookup;
  session.lookup = async (input, hooks) => {
    const outcome = await originalLookup(input, hooks);
    if (outcome.ok && session.lastLink) parenthetical.offerLink(session.lastLink);
    return outcome;
  };

  panel.textContent = "";
  panel.appendChild(h("p", { class: "tool-hint", text: "Cite a source, or find a quote in your own material. Citations are built by the app from the source's own details, so check them against the source." }));
  [generator, parenthetical, quoteFinder].forEach(card => panel.appendChild(card.el));

  return {
    refresh() {
      if (quoteFinder.refresh) quoteFinder.refresh();
    },
    reset() {
      generator.reset();
      parenthetical.reset();
      quoteFinder.refresh();
    }
  };
}

export { createCitationsTab };