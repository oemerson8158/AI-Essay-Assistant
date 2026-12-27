///////////////////////////////////////////////////////////////////////////
// citationsTab.js
//  The Citations tab: citation generator, in-text citation, and quote finder.
//
//  createCitationsTab({ panel, host }) returns { refresh, reset }.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { h } from "./dom.js";
import { createQuoteFinderCard } from "./quoteFinder.js";
import { createCitationSession } from "./citationLookup.js";
import { createCitationGeneratorCard } from "./citationGenerator.js";
import { createParentheticalCard } from "./parentheticalCard.js";

///////////////////////////////////////////////////////////////////////////
//  Function: createCitationsTab
//  Inputs: { panel, host }
//  Outputs: { refresh, reset }
///////////////////////////////////////////////////////////////////////////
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