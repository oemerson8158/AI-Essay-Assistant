///////////////////////////////////////////////////////////////////////////
// chunking.js
//  Cuts each page of a source into the windows the quote finder searches
//  (Architecture 7.10, Build Plan 7.2): runs of two or three sentences, at
//  most about 450 characters, each overlapping the one before it by one
//  sentence, so a quote that falls across a boundary is still whole in at
//  least one window.
//
//  A chunk is { p, s, e }: the page index and the start and end offsets
//  into that page's text. The chunk's text is never stored; it is re-cut
//  with chunkText(), which is why a source's vectors only need { p, s, e, v }.
//
//  The tuning knobs are constants at the top, because Build Plan 7.8 asks
//  you to adjust the chunk size if the quote finder falls short. Changing
//  any of them changes every chunk, so sources indexed earlier must be
//  indexed again (bump CHUNKING_VERSION so the app knows).
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { splitSentences } from "./sentences.js";

const MAX_CHUNK_CHARS = 450;       // a window stops growing before it passes this
const MAX_SENTENCES = 3;           // and never more than this many
const MAX_SENTENCE_CHARS = 600;    // a single longer sentence is cut at a space
const CHUNKING_VERSION = 1;        // recorded with each source's index

///////////////////////////////////////////////////////////////////////////
//  Function: cutLongSpan
//  Inputs: text, span ({ start, end })
//  Outputs: [{ start, end }] — the span itself, or if it is longer than
//    MAX_SENTENCE_CHARS, pieces cut at spaces. (A page with no punctuation,
//    like a list or a poem, would otherwise become one enormous chunk, and
//    the embedding model reads only about 512 tokens.)
///////////////////////////////////////////////////////////////////////////
function cutLongSpan(text, span) {
  if (span.end - span.start <= MAX_SENTENCE_CHARS) return [span];

  const pieces = [];
  let start = span.start;
  while (span.end - start > MAX_SENTENCE_CHARS) {
    let cut = start + MAX_SENTENCE_CHARS;
    const space = text.lastIndexOf(" ", cut);
    if (space > start + MAX_SENTENCE_CHARS / 2) cut = space;
    pieces.push({ start, end: cut });
    start = cut;
    while (start < span.end && /\s/.test(text[start])) start++;
  }
  if (start < span.end) pieces.push({ start, end: span.end });
  return pieces;
}

///////////////////////////////////////////////////////////////////////////
//  Function: chunkPage
//  Inputs: text (one page's text), pageIndex
//  Outputs: [{ p, s, e }] the page's windows, in order
//  Summary: Starts a window at a sentence, adds following sentences while
//    there are fewer than MAX_SENTENCES and the window stays within
//    MAX_CHUNK_CHARS (a window always has at least one sentence, even a long
//    one), then
//    starts the next window at the last sentence of this one. A page that is
//    one sentence long gives one chunk.
///////////////////////////////////////////////////////////////////////////
function chunkPage(text, pageIndex) {
  const sentences = splitSentences(text).flatMap(span => cutLongSpan(text, span));
  const chunks = [];
  if (!sentences.length) return chunks;

  let i = 0;
  while (i < sentences.length) {
    let last = i;
    while (
      last + 1 < sentences.length &&
      last - i + 1 < MAX_SENTENCES &&
      sentences[last + 1].end - sentences[i].start <= MAX_CHUNK_CHARS
    ) {
      last++;
    }

    chunks.push({ p: pageIndex, s: sentences[i].start, e: sentences[last].end });

    if (last >= sentences.length - 1) break;
    i = last > i ? last : i + 1; // overlap by one sentence, but always move forward
  }

  return chunks;
}

///////////////////////////////////////////////////////////////////////////
//  Function: chunkSource
//  Inputs: pages ([{ index, label, text }])
//  Outputs: [{ p, s, e }] every page's chunks, in page order. The position
//    of a chunk in this list is its number, which is how saved vectors are
//    matched back to chunks when indexing resumes.
///////////////////////////////////////////////////////////////////////////
function chunkSource(pages) {
  return pages.flatMap(page => chunkPage(page.text, page.index));
}

///////////////////////////////////////////////////////////////////////////
//  Function: chunkText
//  Inputs: pageText, chunk ({ s, e })
//  Outputs: The chunk's text
///////////////////////////////////////////////////////////////////////////
function chunkText(pageText, chunk) {
  return pageText.slice(chunk.s, chunk.e);
}

export {
  chunkPage,
  chunkSource,
  chunkText,
  MAX_CHUNK_CHARS,
  CHUNKING_VERSION
};