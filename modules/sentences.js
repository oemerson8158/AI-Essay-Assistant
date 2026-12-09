///////////////////////////////////////////////////////////////////////////
// sentences.js
//  Splits text into sentences and reports where each one sits, so the
//  chunker (chunking.js) can cut a page into overlapping windows and still
//  point back at exact positions in the page text.
//
//  The plan says to port the Reader's lens.js splitter. That file wasn't
//  available when this was written, so this is a fresh splitter with the
//  same job. If you'd rather keep the Reader's behavior exactly, replace
//  splitSentences() with it and keep the return shape: [{ start, end }].
//
//  A sentence ends at ".", "!" or "?" (plus any closing quote or bracket)
//  followed by whitespace and then something that starts a sentence. It does
//  NOT end after a common abbreviation ("Dr.", "Mrs.", "vs.", "Fig."), after
//  a single-letter initial ("J. K. Rowling"), or when the next word starts
//  with a lowercase letter. A blank line always ends a sentence.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

// Words that end in a period without ending the sentence (lowercase, no dot).
const ABBREVIATIONS = new Set([
  "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "mt", "vs", "fig", "figs",
  "no", "nos", "vol", "vols", "pp", "ch", "sec", "eg", "ie", "cf", "approx", "dept", "est", "inc", "ltd", "gen", "gov", "sen", "rep", "rev", "col", "lt", "capt", "sgt"
]);

const SENTENCE_BOUNDARY = /([.!?]+["'\u201d\u2019)\]]*)(\s+)|(\n[ \t]*\n)/g;

///////////////////////////////////////////////////////////////////////////
//  Function: startsSentence
//  Inputs: ch (the character after the whitespace)
//  Outputs: true if a sentence could begin with it (an uppercase letter, a
//    digit, an opening quote or bracket, or a letter with no case such as
//    Chinese)
///////////////////////////////////////////////////////////////////////////
function startsSentence(ch) {
  if (!ch) return false;
  if (/[\d"'\u201c\u2018(\[]/.test(ch)) return true;
  if (ch.toLowerCase() !== ch.toUpperCase()) return ch === ch.toUpperCase();
  return /\p{L}/u.test(ch);
}

///////////////////////////////////////////////////////////////////////////
//  Function: wordBefore
//  Inputs: text, index (where the sentence punctuation begins)
//  Outputs: The whitespace-delimited word that ends just before index, with
//    leading punctuation removed
///////////////////////////////////////////////////////////////////////////
function wordBefore(text, index) {
  let i = index;
  while (i > 0 && !/\s/.test(text[i - 1])) i--;
  return text.slice(i, index).replace(/^[^\p{L}\p{N}]+/u, "");
}

///////////////////////////////////////////////////////////////////////////
//  Function: splitSentences
//  Inputs: text
//  Outputs: [{ start, end }] one per sentence, in order, with no leading or
//    trailing whitespace included, so text.slice(start, end) is the sentence.
//    Sentences never overlap and never include blank-line breaks.
///////////////////////////////////////////////////////////////////////////
function splitSentences(text) {
  const source = String(text || "");
  const spans = [];
  let begin = 0;

  const push = (from, to) => {
    let s = from;
    let e = to;
    while (s < e && /\s/.test(source[s])) s++;
    while (e > s && /\s/.test(source[e - 1])) e--;
    if (e > s) spans.push({ start: s, end: e });
  };

  SENTENCE_BOUNDARY.lastIndex = 0;
  let m;
  while ((m = SENTENCE_BOUNDARY.exec(source)) !== null) {
    if (m[3]) {
      push(begin, m.index);
      begin = SENTENCE_BOUNDARY.lastIndex;
      continue;
    }

    const next = source[SENTENCE_BOUNDARY.lastIndex];
    if (!startsSentence(next)) continue;

    if (m[1] === ".") {
      const word = wordBefore(source, m.index);
      if (ABBREVIATIONS.has(word.toLowerCase().replace(/\./g, ""))) continue;
      if (/^\p{Lu}$/u.test(word)) continue; // an initial, like the J in J. K. Rowling
    }

    push(begin, m.index + m[1].length);
    begin = SENTENCE_BOUNDARY.lastIndex;
  }

  push(begin, source.length);
  return spans;
}

export { splitSentences };