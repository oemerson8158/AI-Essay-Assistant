///////////////////////////////////////////////////////////////////////////
// formatRoles.js
//  Role detection for the Format tab (Architecture 7.8, Build Plan 9.3).
//
//  Formatting is "paragraph roles plus style rules": every paragraph of the
//  essay gets one role (title, h1, h2, h3, body, blockquote, refsTitle,
//  refEntry), stored as data-role, and the style decides how each role
//  looks. This file works out the roles.
//
//  Code decides everything it can:
//    - a short line that says Works Cited, References, Bibliography and so
//      on, and everything after it, is the reference list
//    - a <blockquote>, or a paragraph that is one long quotation, is a block
//      quote
//    - everything else that clearly reads as a sentence or paragraph is body
//  Only short lines with no sentence ending (they could be a title, a
//  heading, or just a short line of body text) are "candidates". Those go to
//  /format/analyze, and the AI sees a short excerpt of each, never the
//  essay. Nothing the AI says is trusted blindly: roles are checked here,
//  and heading levels are tidied so the first heading is level 1 and none
//  is skipped.
//
//  Roles the student has already been given (from an earlier Format) are
//  kept, so switching styles never needs the AI again; "check every
//  paragraph again" ignores them.
//
//  readBlocks needs a browser's DOM (it reuses the sanitizer); the rest is
//  plain functions.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { sanitizeHtml } from "./sanitize.js";
import { blockQuoteMinWords } from "./formatRules.js";

// A line that is only one of these (optionally with a colon) is the heading
// of the reference list.
const REFS_HEADING = /^(works cited|works consulted|references?|reference list|list of references|bibliography|annotated bibliography|sources cited|sources|literature cited|cited works|texts cited)$/i;

// Roles that count as already decided when they are found on a paragraph.
const KEEP_ROLES = new Set(["title", "h1", "h2", "h3", "body", "blockquote"]);

const MAX_HEADING_WORDS = 12;
const MAX_TITLE_WORDS = 20;
const MAX_KEPT_HEADING_WORDS = 25;   // a stored heading longer than this has probably been rewritten
const TOP_BLOCKS = 3;                // "near the top" means among the first three paragraphs

///////////////////////////////////////////////////////////////////////////
//  Function: collapse
//  Inputs: text
//  Outputs: The text with every run of whitespace turned into one space
///////////////////////////////////////////////////////////////////////////
function collapse(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

///////////////////////////////////////////////////////////////////////////
//  Function: countWords
//  Inputs: text
//  Outputs: How many words the text has
///////////////////////////////////////////////////////////////////////////
function countWords(text) {
  const t = collapse(text);
  return t ? t.split(" ").length : 0;
}

///////////////////////////////////////////////////////////////////////////
//  Function: isAllBold
//  Inputs: element
//  Outputs: true if every piece of text in it is inside <b> or <strong>.
//    A student who bolded a whole line is telling us it is a heading.
///////////////////////////////////////////////////////////////////////////
function isAllBold(element) {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let sawText = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    sawText = true;
    let parent = node.parentElement;
    let bold = false;
    while (parent && parent !== element) {
      if (parent.localName === "b" || parent.localName === "strong") { bold = true; break; }
      parent = parent.parentElement;
    }
    if (!bold) return false;
  }
  return sawText;
}

///////////////////////////////////////////////////////////////////////////
//  Function: readBlocks
//  Inputs: html (the essay's HTML)
//  Outputs: One description per top-level block, in order:
//    { index, tag, role, generated, text, words, empty, bold, inner }
//      role       the data-role it already has ("" if none)
//      generated  true for a block the app made (data-generated)
//      text       the visible text, whitespace collapsed (a <br> is a space)
//      inner      the block's inner HTML (already sanitized)
//  Summary: The HTML is sanitized first, so what comes out is exactly what
//    the editor would keep.
///////////////////////////////////////////////////////////////////////////
function readBlocks(html) {
  const clean = sanitizeHtml(typeof html === "string" ? html : "");
  if (!clean) return [];

  const parsed = new DOMParser().parseFromString(clean, "text/html");
  return Array.from(parsed.body.children).map((el, index) => {
    const clone = el.cloneNode(true);
    clone.querySelectorAll("br").forEach(br => br.replaceWith(" "));
    const text = collapse(clone.textContent);

    return {
      index,
      tag: el.localName,
      role: el.getAttribute("data-role") || "",
      generated: el.hasAttribute("data-generated"),
      text,
      words: countWords(text),
      empty: text === "",
      bold: isAllBold(el),
      inner: el.innerHTML
    };
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: endsLikeSentence
//  Inputs: text
//  Outputs: true if the text ends the way a sentence does (a period,
//    question mark, exclamation mark, semicolon or comma, allowing a closing
//    quote or bracket after it)
///////////////////////////////////////////////////////////////////////////
function endsLikeSentence(text) {
  return /[.!?;,\u2026]["\u201d\u2019')\]]*$/.test(text);
}

///////////////////////////////////////////////////////////////////////////
//  Function: looksLikeHeading
//  Inputs: block, maxWords (default 12)
//  Outputs: true for a short line that doesn't end like a sentence and
//    starts with a capital letter, digit, or opening quote or bracket
///////////////////////////////////////////////////////////////////////////
function looksLikeHeading(block, maxWords = MAX_HEADING_WORDS) {
  if (block.empty || block.words > maxWords || block.text.length > 140) return false;
  if (endsLikeSentence(block.text)) return false;
  return /^[\p{Lu}\p{N}\u201c"(\[]/u.test(block.text);
}

///////////////////////////////////////////////////////////////////////////
//  Function: isRefsHeading
//  Inputs: block
//  Outputs: true if the block is a lone line naming the reference list
//    ("Works Cited", "References", "Bibliography", and so on)
///////////////////////////////////////////////////////////////////////////
function isRefsHeading(block) {
  if (block.empty || block.generated || block.words > 3) return false;
  return REFS_HEADING.test(block.text.replace(/[:.]+$/, "").trim());
}

///////////////////////////////////////////////////////////////////////////
//  Function: isWholeQuote
//  Inputs: block, minWords
//  Outputs: true if the paragraph is one long quotation: it opens with a
//    quotation mark, closes with one (optionally followed by a short
//    citation), and has at least minWords words
///////////////////////////////////////////////////////////////////////////
function isWholeQuote(block, minWords) {
  if (block.words < minWords) return false;
  if (!/^["\u201c]/.test(block.text)) return false;
  return /["\u201d]\s*[.,;]?\s*$/.test(block.text) || /["\u201d]\s*\([^)]{1,80}\)\s*[.,;]?\s*$/.test(block.text);
}

///////////////////////////////////////////////////////////////////////////
//  Function: detectRoles
//  Inputs: blocks (from readBlocks), { styleId, keepExisting }
//    keepExisting (default true) keeps roles from an earlier Format;
//    false checks every paragraph again
//  Outputs: { roles, candidates, refsAt }
//    roles       an array the length of blocks: a role for each paragraph
//                code could decide, "" for one it skipped (empty or
//                generated) and for a candidate still to be decided
//    candidates  [{ i, kind: "title" | "heading", top }] the short lines
//                that need the AI (or the fallback)
//    refsAt      the index of the reference-list heading, or -1
///////////////////////////////////////////////////////////////////////////
function detectRoles(blocks, { styleId = "mla", keepExisting = true } = {}) {
  const minWords = blockQuoteMinWords(styleId);
  const roles = blocks.map(() => "");
  const candidates = [];
  const content = blocks.filter(b => !b.generated && !b.empty);

  // ---- The reference list: the LAST lone heading with something before it ----
  let refsAt = -1;
  for (let k = content.length - 1; k >= 1; k--) {
    if (isRefsHeading(content[k])) { refsAt = content[k].index; break; }
  }

  content.forEach((block, position) => {
    if (refsAt !== -1) {
      if (block.index === refsAt) { roles[block.index] = "refsTitle"; return; }
      if (block.index > refsAt) { roles[block.index] = "refEntry"; return; }
    }

    // A role from an earlier Format is kept unless it no longer makes sense.
    if (keepExisting && KEEP_ROLES.has(block.role)) {
      const heading = block.role === "title" || /^h[123]$/.test(block.role);
      const stale = heading && (block.words > MAX_KEPT_HEADING_WORDS || (block.role === "title" && position >= TOP_BLOCKS));
      if (!stale) { roles[block.index] = block.role; return; }
    }

    if (block.tag === "blockquote") { roles[block.index] = "blockquote"; return; }
    if (/^h[123]$/.test(block.tag)) { roles[block.index] = block.tag; return; }
    if (isWholeQuote(block, minWords)) { roles[block.index] = "blockquote"; return; }

    const top = position < TOP_BLOCKS;
    if (position === 0 && looksLikeHeading(block, MAX_TITLE_WORDS)) {
      candidates.push({ i: block.index, kind: "title", top });
    } else if (looksLikeHeading(block)) {
      candidates.push({ i: block.index, kind: "heading", top });
    } else {
      roles[block.index] = "body";
    }
  });

  return { roles, candidates, refsAt };
}

///////////////////////////////////////////////////////////////////////////
//  Function: fallbackRole
//  Inputs: block, candidate
//  Outputs: The role to give a candidate when the AI wasn't asked or
//    couldn't answer: the first line at the top is the title, a line the
//    student made bold or typed in capitals is a level-1 heading, and
//    anything else stays body text (the safe choice).
///////////////////////////////////////////////////////////////////////////
function fallbackRole(block, candidate) {
  if (candidate.kind === "title" && candidate.top) return "title";
  const letters = block.text.replace(/[^\p{L}]/gu, "");
  const shouting = letters.length >= 3 && letters === letters.toUpperCase();
  if (block.bold || shouting) return "h1";
  return "body";
}

///////////////////////////////////////////////////////////////////////////
//  Function: compressHeadingLevels
//  Inputs: roles (array; changed in place)
//  Outputs: Renumbers the heading levels in use so they are consecutive from
//    1: levels {2, 3} become {1, 2}, and {1, 3} become {1, 2}. APA says to
//    use headings in order, starting with level 1, and a model's levels are
//    not always tidy.
///////////////////////////////////////////////////////////////////////////
function compressHeadingLevels(roles) {
  const used = [...new Set(roles.filter(r => /^h[123]$/.test(r)).map(r => Number(r[1])))].sort((a, b) => a - b);
  const map = new Map(used.map((level, k) => [`h${level}`, `h${k + 1}`]));
  for (let i = 0; i < roles.length; i++) {
    if (map.has(roles[i])) roles[i] = map.get(roles[i]);
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: resolveRoles
//  Inputs: blocks, detected (from detectRoles), ai (an object { [index]:
//    role } from /format/analyze, or null), { fallback }
//    fallback — when true, a candidate the AI didn't decide gets
//    fallbackRole; when false it stays body text
//  Outputs: { roles, refsAt, unsure, aiUsed }
//    roles   the final role of every paragraph ("" for empty and generated)
//    unsure  how many candidates were decided by the fallback because no
//            answer was available
//  Summary: Only an answer for a candidate is used. The AI may name any of
//    the eight roles, but "title" is accepted only for a paragraph at the top
//    (and once), and "refsTitle" only when code found no reference-list
//    heading. Anything else is ignored.
///////////////////////////////////////////////////////////////////////////
function resolveRoles(blocks, detected, ai, { fallback = true } = {}) {
  const roles = detected.roles.slice();
  let refsAt = detected.refsAt;
  let unsure = 0;
  let aiUsed = false;
  let titleTaken = roles.includes("title");

  const allowed = new Set(["title", "h1", "h2", "h3", "body", "blockquote", "refsTitle"]);
  let aiRefsAt = -1;

  detected.candidates.forEach(cand => {
    const block = blocks[cand.i];
    const said = ai && typeof ai[cand.i] === "string" ? ai[cand.i] : "";

    let role = "";
    if (allowed.has(said)) {
      aiUsed = true;
      role = said;
      if (role === "title" && (!cand.top || titleTaken)) role = "body";
      if (role === "refsTitle") {
        if (refsAt === -1 && cand.i > aiRefsAt) aiRefsAt = cand.i;
        role = "body";
      }
    } else if (fallback) {
      role = fallbackRole(block, cand);
      if (role === "title" && titleTaken) role = "body";
      unsure++;
    } else {
      role = "body";
      unsure++;
    }

    if (role === "title") titleTaken = true;
    roles[cand.i] = role;
  });

  // The AI found a reference-list heading code didn't: everything after it is an entry.
  if (aiRefsAt !== -1 && refsAt === -1) {
    refsAt = aiRefsAt;
    blocks.forEach(b => {
      if (b.generated || b.empty) return;
      if (b.index === refsAt) roles[b.index] = "refsTitle";
      else if (b.index > refsAt) roles[b.index] = "refEntry";
    });
  }

  compressHeadingLevels(roles);
  return { roles, refsAt, unsure, aiUsed };
}

///////////////////////////////////////////////////////////////////////////
//  Function: sortKey
//  Inputs: text (a reference entry)
//  Outputs: A lowercase key for alphabetical order: leading quotation marks,
//    brackets and the words "the", "a", "an" are ignored
///////////////////////////////////////////////////////////////////////////
function sortKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/^[\s"'\u201c\u2018(\[]+/, "")
    .replace(/^(the|a|an)\s+/, "")
    .replace(/[^\p{L}\p{N} ]/gu, "");
}

///////////////////////////////////////////////////////////////////////////
//  Function: refsAreAlphabetical
//  Inputs: blocks, roles
//  Outputs: true if the reference entries are in alphabetical order (entries
//    that start with a dash, meaning "same author as above", are skipped).
//    All four styles want an alphabetical list.
///////////////////////////////////////////////////////////////////////////
function refsAreAlphabetical(blocks, roles) {
  const keys = blocks
    .filter(b => roles[b.index] === "refEntry" && !/^[-\u2013\u2014_]/.test(b.text))
    .map(b => sortKey(b.text));
  for (let i = 1; i < keys.length; i++) {
    if (keys[i - 1].localeCompare(keys[i], "en", { sensitivity: "base" }) > 0) return false;
  }
  return true;
}

export {
  REFS_HEADING,
  collapse,
  countWords,
  readBlocks,
  looksLikeHeading,
  isRefsHeading,
  isWholeQuote,
  detectRoles,
  fallbackRole,
  compressHeadingLevels,
  resolveRoles,
  refsAreAlphabetical
};