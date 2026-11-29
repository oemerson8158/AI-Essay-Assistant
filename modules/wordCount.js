///////////////////////////////////////////////////////////////////////////
// wordCount.js
//  Counts words the way Microsoft Word does: a word is a run of characters
//  between spaces, and a run with no letter or digit in it (a lone dash or
//  quotation mark) doesn't count. So "well-known" is one word, and so are
//  "don't" and "3.5".
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: countWords
//  Inputs: text (any string)
//  Outputs: The number of words in it
///////////////////////////////////////////////////////////////////////////
function countWords(text) {
  if (typeof text !== "string" || text === "") return 0;

  let count = 0;
  text.split(/\s+/).forEach(piece => {
    if (/[\p{L}\p{N}]/u.test(piece)) count++;
  });
  return count;
}

export { countWords };