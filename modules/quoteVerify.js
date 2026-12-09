///////////////////////////////////////////////////////////////////////////
// quoteVerify.js
//  The check that keeps a made-up quote from ever reaching a student
//  (Architecture 7.10 step 4, Build Plan 7.7). The AI returns a quote; this
//  decides whether those words really appear, in order, in the source page.
//
//  Both the quote and the page are put through the same normalizer, which
//  only smooths away differences a PDF or a model introduces without
//  changing any word:
//    - whitespace, including line breaks and non-breaking spaces, becomes
//      one space
//    - curly and angle quotation marks become straight ones, and the
//      ellipsis character becomes three dots
//    - ligatures and full-width characters are expanded (NFKC)
//    - soft hyphens and hyphens are dropped, and a hyphen that ends a line
//      joins the word with the next line, so "well-known", "well-" broken
//      across a line, and "wellknown" all match
//    - dashes (en, em, minus) become a space, so "word\u2014word" and
//      "word \u2014 word" match
//  Case and every letter and digit are kept exactly. A quote with a changed,
//  added, or missing word does not match.
//
//  On a match, verifyQuote returns where the quote sits in the ORIGINAL page
//  text. The app shows the page's own words (page.slice(start, end)), not the
//  model's, so what the student sees is word-for-word from the source.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const MIN_QUOTE_WORDS = 3;     // a shorter "quote" is too easy to match by chance
const MAX_QUOTE_CHARS = 700;

// Characters that become one straight character.
const QUOTE_MAP = new Map([
  ["\u2018", "'"], ["\u2019", "'"], ["\u201a", "'"], ["\u201b", "'"], ["\u2032", "'"], ["\u00b4", "'"], ["`", "'"],
  ["\u201c", "\""], ["\u201d", "\""], ["\u201e", "\""], ["\u201f", "\""], ["\u2033", "\""], ["\u00ab", "\""], ["\u00bb", "\""]
]);

// Characters dropped entirely (hyphens and soft hyphen).
const DROPPED = new Set(["-", "\u00ad", "\u2010", "\u2011"]);

// Characters that act as a space (dashes, and every kind of whitespace).
const SPACE_LIKE = new Set(["\u2013", "\u2014", "\u2015", "\u2212"]);

///////////////////////////////////////////////////////////////////////////
//  Function: normalizeWithMap
//  Inputs: text
//  Outputs: { norm, map } — norm is the normalized text; map[i] is the index
//    in the original text of the character norm[i] came from. Leading and
//    trailing spaces are not kept, and runs of spaces become one.
///////////////////////////////////////////////////////////////////////////
function normalizeWithMap(text) {
  const source = String(text || "");
  const chars = [];
  const map = [];

  let pendingSpace = false;
  let pendingSpaceIndex = -1;

  const addChar = (ch, index) => {
    if (pendingSpace && chars.length > 0) {
      chars.push(" ");
      map.push(pendingSpaceIndex);
    }
    pendingSpace = false;
    chars.push(ch);
    map.push(index);
  };

  for (let i = 0; i < source.length; ) {
    const codePoint = source.codePointAt(i);
    const raw = String.fromCodePoint(codePoint);
    const width = raw.length;

    // A hyphen at the end of a line, with the rest of the word on the next
    // line ("well-\nknown"), joins the word: drop the hyphen and the break.
    if ((raw === "-" || raw === "\u2010") && i > 0 && /\p{L}/u.test(source[i - 1])) {
      let j = i + width;
      while (j < source.length && /\s/.test(source[j])) j++;
      if (j > i + width && /\n/.test(source.slice(i + width, j)) && /\p{L}/u.test(source[j] || "")) {
        i = j;
        continue;
      }
    }

    const expanded = raw.normalize("NFKC");
    for (const piece of expanded) {
      if (DROPPED.has(piece)) continue;

      if (SPACE_LIKE.has(piece) || /\s/u.test(piece)) {
        if (!pendingSpace) pendingSpaceIndex = i;
        pendingSpace = true;
        continue;
      }

      if (piece === "\u2026") {
        addChar(".", i); addChar(".", i); addChar(".", i);
        continue;
      }

      addChar(QUOTE_MAP.get(piece) || piece, i);
    }

    i += width;
  }

  return { norm: chars.join(""), map };
}

///////////////////////////////////////////////////////////////////////////
//  Function: stripOuterQuotes
//  Inputs: quote
//  Outputs: The quote without a matching pair of quotation marks around the
//    whole of it (models often wrap a quote in them), and trimmed
///////////////////////////////////////////////////////////////////////////
function stripOuterQuotes(quote) {
  let q = String(quote || "").trim();
  const pairs = [["\"", "\""], ["\u201c", "\u201d"], ["'", "'"], ["\u2018", "\u2019"], ["\u00ab", "\u00bb"]];
  for (const [open, close] of pairs) {
    if (q.length >= 2 && q.startsWith(open) && q.endsWith(close)) {
      q = q.slice(1, -1).trim();
      break;
    }
  }
  return q;
}

///////////////////////////////////////////////////////////////////////////
//  Function: verifyQuote
//  Inputs: quote (from the AI), pageText (the source page it should come
//    from)
//  Outputs: { ok: true, start, end } where pageText.slice(start, end) is the
//    quote as the source words it, or { ok: false, reason } where reason is
//    "empty", "too_short", "too_long" or "not_found"
///////////////////////////////////////////////////////////////////////////
function verifyQuote(quote, pageText) {
  const cleaned = stripOuterQuotes(quote);
  if (!cleaned) return { ok: false, reason: "empty" };
  if (cleaned.length > MAX_QUOTE_CHARS) return { ok: false, reason: "too_long" };

  const wanted = normalizeWithMap(cleaned).norm;
  if (!wanted) return { ok: false, reason: "empty" };
  if (wanted.split(" ").filter(Boolean).length < MIN_QUOTE_WORDS) return { ok: false, reason: "too_short" };

  const page = normalizeWithMap(pageText);
  const at = page.norm.indexOf(wanted);
  if (at === -1) return { ok: false, reason: "not_found" };

  const start = page.map[at];
  const lastNorm = at + wanted.length - 1;
  const lastOriginal = page.map[lastNorm];

  // The last matched character may be the first code unit of a longer
  // character or a ligature; extend to the end of that character.
  const lastCodePoint = String(pageText).codePointAt(lastOriginal);
  const end = lastOriginal + (lastCodePoint > 0xffff ? 2 : 1);

  return { ok: true, start, end };
}

export { normalizeWithMap, verifyQuote, stripOuterQuotes, MIN_QUOTE_WORDS, MAX_QUOTE_CHARS };