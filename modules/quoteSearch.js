///////////////////////////////////////////////////////////////////////////
// quoteSearch.js
//  The quote finder's pipeline (Architecture 7.10, Build Plan 7.7), with no
//  UI and no direct network or Firebase calls. Everything it needs is
//  passed in, so the app, the unit tests, and the evaluation page all run
//  this same code.
//
//    1. Embed the student's description as a query.
//    2. Compare it with the stored vectors of every ready source and keep
//       the TOP_K best chunks scoring at least MIN_SCORE.
//    3. Ask the AI which candidate fits and for the exact quote.
//    4. VERIFY the quote against the source's page text (quoteVerify.js). If
//       it isn't there word for word, ask once more; if it still isn't,
//       give up. A quote that fails verification is never returned.
//
//  What a student sees is the source's own words, cut from the page text at
//  the verified position, not the AI's copy of them.
//
//  The two tuning knobs (TOP_K, MIN_SCORE) are here because Build Plan 7.8
//  has you adjust them while evaluating. MIN_SCORE is the main guard against
//  quote requests about things that are not in the source: with no chunk
//  above it, the AI is never asked.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { toQuery, topK } from "./vectors.js";
import { chunkText } from "./chunking.js";
import { verifyQuote } from "./quoteVerify.js";

const TOP_K = 8;          // candidate passages sent to the AI
const MIN_SCORE = 0.45;   // cosine similarity a chunk needs to be a candidate

const NOT_FOUND_MESSAGE = "Sorry, couldn\u2019t find a quote matching that description.";

///////////////////////////////////////////////////////////////////////////
//  Function: describePage
//  Inputs: source ({ paged, hasPageLabels }), page ({ index, label })
//  Outputs: { text, numbered } — text is what to show beside a quote:
//    "Page 214" for a paged file (the printed label if the PDF has one,
//    otherwise the position), or a note that the file has no page numbers
//    (a Word or text file, whose "pages" are only reading pieces).
///////////////////////////////////////////////////////////////////////////
function describePage(source, page) {
  if (source && source.paged) {
    const label = page && typeof page.label === "string" && page.label ? page.label : String((page ? page.index : 0) + 1);
    return { text: `Page ${label}`, numbered: true };
  }
  return { text: "This file has no page numbers.", numbered: false };
}

///////////////////////////////////////////////////////////////////////////
//  Function: findQuote
//  Inputs: {
//    description,
//    sources         [{ id, name, paged, hasPageLabels }] — ready sources to search
//    loadVectors(id) Promise of decoded entries [{ p, s, e, vec, norm }]
//    loadPages(id)   Promise of [{ index, label, text }]
//    embedQuery(text) Promise of { ok, vector (base64) } or { ok: false, message, cancelled }
//    pickQuote({ description, candidates, retry }) as api.js pickQuote
//    shouldStop(), setStatus(text),
//    topK, minScore  (default TOP_K, MIN_SCORE)
//  }
//  Outputs: Promise of one of
//    { ok: true, quote, source, page, pageInfo, start, end, score }
//        — quote is the source's own words; source and page are the records;
//          start and end are offsets into page.text
//    { ok: false, reason: "none" | "unverified", debug }
//        — nothing found, or the AI's quote could not be verified. Both are
//          shown to the student as NOT_FOUND_MESSAGE.
//    { ok: false, reason: "error", message }
//    { ok: false, reason: "cancelled" }
///////////////////////////////////////////////////////////////////////////
async function findQuote({
  description,
  sources,
  loadVectors,
  loadPages,
  embedQuery,
  pickQuote,
  shouldStop = () => false,
  setStatus = () => {},
  topK: k = TOP_K,
  minScore = MIN_SCORE
}) {
  const wanted = String(description || "").trim();
  if (!wanted) return { ok: false, reason: "error", message: "Describe the quote you're looking for first." };
  if (!sources.length) return { ok: false, reason: "none", debug: { candidates: 0 } };

  // 1. The query vector.
  setStatus("Searching your sources\u2026");
  const embedded = await embedQuery(wanted);
  if (!embedded.ok) {
    return embedded.cancelled ? { ok: false, reason: "cancelled" } : { ok: false, reason: "error", message: embedded.message };
  }
  const query = toQuery(embedded.vector);
  if (!query) return { ok: false, reason: "error", message: "The server sent back something unexpected. Try again." };
  if (shouldStop()) return { ok: false, reason: "cancelled" };

  // 2. The best chunks across every source.
  let pools;
  try {
    pools = await Promise.all(sources.map(async source => ({ sourceId: source.id, entries: await loadVectors(source.id) })));
  } catch (err) {
    console.error("QUOTE: couldn't load vectors:", err);
    return { ok: false, reason: "error", message: "Couldn't read your sources' search data. Check your connection and try again." };
  }
  if (shouldStop()) return { ok: false, reason: "cancelled" };

  const hits = topK(query, pools, k, minScore);
  if (!hits.length) return { ok: false, reason: "none", debug: { candidates: 0 } };

  // The page text each candidate needs.
  const sourceById = new Map(sources.map(s => [s.id, s]));
  const pagesBySource = new Map();
  try {
    for (const id of new Set(hits.map(h => h.sourceId))) {
      pagesBySource.set(id, new Map((await loadPages(id)).map(p => [p.index, p])));
    }
  } catch (err) {
    console.error("QUOTE: couldn't load pages:", err);
    return { ok: false, reason: "error", message: "Couldn't read your sources. Check your connection and try again." };
  }

  const usable = hits
    .map(h => {
      const page = pagesBySource.get(h.sourceId).get(h.p);
      return page ? { ...h, page, source: sourceById.get(h.sourceId), text: chunkText(page.text, h) } : null;
    })
    .filter(c => c && c.text.trim());
  if (!usable.length) return { ok: false, reason: "none", debug: { candidates: 0 } };

  const debug = { candidates: usable.length, topScore: usable[0].score };

  // 3 and 4. Ask, then verify; one more try if the quote doesn't check out.
  for (let attempt = 0; attempt < 2; attempt++) {
    setStatus(attempt === 0 ? "Choosing the best quote\u2026" : "Checking again\u2026");
    const pick = await pickQuote({ description: wanted, candidates: usable.map(c => c.text), retry: attempt === 1 });

    if (!pick.ok) {
      return pick.cancelled ? { ok: false, reason: "cancelled" } : { ok: false, reason: "error", message: pick.message };
    }
    if (!pick.found) return { ok: false, reason: "none", debug };
    if (shouldStop()) return { ok: false, reason: "cancelled" };

    const chosen = usable[pick.index];
    if (!chosen) continue;

    // The chosen candidate's page first, then the other candidates' pages
    // (the AI sometimes numbers the right passage wrongly). Whichever page
    // the words are found on, they are found exactly.
    const order = [chosen, ...usable.filter(c => c !== chosen)];
    const tried = new Set();
    for (const candidate of order) {
      const key = `${candidate.sourceId}:${candidate.p}`;
      if (tried.has(key)) continue;
      tried.add(key);

      const check = verifyQuote(pick.quote, candidate.page.text);
      if (check.ok) {
        return {
          ok: true,
          quote: candidate.page.text.slice(check.start, check.end),
          source: candidate.source,
          page: candidate.page,
          pageInfo: describePage(candidate.source, candidate.page),
          start: check.start,
          end: check.end,
          score: candidate.score
        };
      }
    }
  }

  return { ok: false, reason: "unverified", debug };
}

export { findQuote, describePage, TOP_K, MIN_SCORE, NOT_FOUND_MESSAGE };