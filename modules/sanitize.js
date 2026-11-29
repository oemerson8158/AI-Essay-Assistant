///////////////////////////////////////////////////////////////////////////
// sanitize.js
//  The allowlist that keeps the essay's HTML safe. The editor's HTML is
//  sanitized on paste, on load, and before save (Architecture 7.1), so
//  nothing a student pastes, or an old or edited record holds, can run code
//  or smuggle in formatting the Format tab doesn't control.
//
//  Allowed elements: p, br, b, strong, i, em, u, h1 to h3, and blockquote.
//  Allowed attributes: data-role and data-generated, on block elements only.
//  Everything else is removed. Elements that merely wrap text (span, a,
//  font, and so on) are unwrapped so their text stays; elements that can
//  carry code or hidden content (script, style, iframe, svg, and so on) are
//  removed with everything inside them.
//
//  The clean HTML is built fresh from the allowed pieces (new elements and
//  text nodes), never by editing the parsed tree in place, so what comes out
//  is exactly what was allowed in. Parsing uses DOMParser, which makes an
//  inert document: scripts don't run and images don't load while it is read.
//
//  Block structure is normalized: loose text and inline elements are wrapped
//  in <p>, <div> and similar become <p>, h4 to h6 become h3, and paragraphs
//  inside a blockquote stay blockquotes. Newlines in the source are layout
//  whitespace, not line breaks, and become spaces.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const INLINE_TAGS = new Set(["b", "strong", "i", "em", "u"]);
const BLOCK_TAGS = new Set(["p", "h1", "h2", "h3", "blockquote"]);

// Elements whose contents are dropped along with the element.
const DROP_WITH_CONTENT = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet",
  "noscript", "template", "svg", "math", "form", "select", "option", "optgroup",
  "textarea", "input", "button", "title", "head", "link", "meta", "base",
  "audio", "video", "canvas", "map", "datalist", "dialog", "slot", "noembed", "noframes"
]);

// Elements that start a new paragraph. Allowed ones keep their tag; the rest
// become <p>, and h4 to h6 become h3.
const BLOCKISH_TAGS = new Set([
  "div", "section", "article", "aside", "header", "footer", "main", "nav", "figure", "figcaption",
  "address", "details", "summary", "ul", "ol", "li", "dl", "dt", "dd", "table", "thead", "tbody",
  "tfoot", "tr", "td", "th", "caption", "pre", "hr", "fieldset", "legend", "center",
  "h4", "h5", "h6"
]);

const MAX_DEPTH = 60;   // deeper than this, only the text is kept
const ATTR_VALUE = /^[A-Za-z][A-Za-z0-9-]{0,30}$/;

///////////////////////////////////////////////////////////////////////////
//  Function: mapBlockTag
//  Inputs: tag (lowercase tag name of a block-level element)
//  Outputs: The tag to use for it: p, h1, h2, h3, or blockquote
///////////////////////////////////////////////////////////////////////////
function mapBlockTag(tag) {
  if (BLOCK_TAGS.has(tag)) return tag;
  if (tag === "h4" || tag === "h5" || tag === "h6") return "h3";
  return "p";
}

///////////////////////////////////////////////////////////////////////////
//  Function: copyBlockAttributes
//  Inputs: source (the original element), target (the clean element)
//  Outputs: Copies data-role and data-generated if their values are plain
//    words. Both are only ever markers for the Format tab, so a short word
//    is all they can hold. Nothing else is copied.
///////////////////////////////////////////////////////////////////////////
function copyBlockAttributes(source, target) {
  const role = source.getAttribute("data-role");
  if (role !== null && ATTR_VALUE.test(role)) target.setAttribute("data-role", role);

  if (source.hasAttribute("data-generated")) target.setAttribute("data-generated", "true");
}

///////////////////////////////////////////////////////////////////////////
//  Function: sanitizeHtml
//  Inputs: html (any string)
//  Outputs: Clean HTML containing only the allowed elements and attributes,
//    or "" if nothing is left. An empty paragraph comes back as
//    <p><br></p>, because that is how a browser keeps an empty line.
///////////////////////////////////////////////////////////////////////////
function sanitizeHtml(html) {
  if (typeof html !== "string" || html === "") return "";

  const parsed = new DOMParser().parseFromString(html, "text/html");
  const outDoc = document.implementation.createHTMLDocument("");
  const container = outDoc.createElement("div");

  let block = null;      // the clean block being filled, if any
  let target = null;     // where inline content goes: the block, or an inline element in it
  let pending = null;    // the block the enclosing element asks for: { tag, source }
  let blocksMade = 0;    // how many blocks have been started so far

  const closeBlock = () => { block = null; target = null; };

  const openBlock = (tag, source) => {
    block = outDoc.createElement(tag);
    if (source) copyBlockAttributes(source, block);
    container.appendChild(block);
    target = block;
    blocksMade++;
  };

  // Start a block for loose content, using the kind the enclosing element
  // asks for (a loose bit of text inside a blockquote is a quoted paragraph).
  const ensureBlock = () => {
    if (!block) openBlock(pending ? pending.tag : "p", pending ? pending.source : null);
  };

  const addText = (text) => {
    const spaced = text.replace(/ *[\t\r\n\f\v][ \t\r\n\f\v]*/g, " ");
    if (spaced === "") return;

    // Layout whitespace between blocks is dropped; so is a space that would
    // start an empty paragraph.
    if ((!block || !block.hasChildNodes()) && spaced.trim() === "") return;
    ensureBlock();
    target.appendChild(outDoc.createTextNode(spaced));
  };

  const walk = (node, depth, forcedTag) => {
    if (node.nodeType === 3) { // text
      addText(node.nodeValue || "");
      return;
    }
    if (node.nodeType !== 1) return; // comments, processing instructions, and so on

    const tag = node.localName ? node.localName.toLowerCase() : "";
    if (DROP_WITH_CONTENT.has(tag)) return;

    if (depth > MAX_DEPTH) { // absurdly deep: keep the words, lose the structure
      addText(node.textContent || "");
      return;
    }

    if (tag === "br") {
      ensureBlock();
      target.appendChild(outDoc.createElement("br"));
      return;
    }

    if (BLOCK_TAGS.has(tag) || BLOCKISH_TAGS.has(tag)) {
      closeBlock();
      const blockTag = forcedTag || mapBlockTag(tag);
      const source = BLOCK_TAGS.has(tag) ? node : null;
      const outer = pending;
      const madeBefore = blocksMade;

      // The block is only started when content arrives, so a container like
      // <ul> or <table> doesn't leave an empty paragraph behind.
      pending = { tag: blockTag, source };

      // Paragraphs inside a blockquote are quoted paragraphs too.
      const childForced = tag === "blockquote" ? "blockquote" : forcedTag;
      node.childNodes.forEach(child => walk(child, depth + 1, childForced));
      closeBlock();

      // An explicitly empty <p> or <h1> is an empty line, not nothing.
      if (blocksMade === madeBefore && BLOCK_TAGS.has(tag)) {
        openBlock(blockTag, source);
        closeBlock();
      }

      pending = outer;
      return;
    }

    if (INLINE_TAGS.has(tag)) {
      ensureBlock();
      const wrapper = outDoc.createElement(tag);
      const previousTarget = target;
      const previousBlock = block;
      target.appendChild(wrapper);
      target = wrapper;

      node.childNodes.forEach(child => walk(child, depth + 1, forcedTag));

      // If a block inside this element closed the paragraph, there is nothing
      // to go back to; otherwise carry on where we were.
      if (block === previousBlock) target = previousTarget;
      return;
    }

    // Any other element (span, a, font, label, img, and so on): keep its
    // children, drop the element itself.
    node.childNodes.forEach(child => walk(child, depth + 1, forcedTag));
  };

  if (parsed.body) parsed.body.childNodes.forEach(child => walk(child, 0, null));

  // ---- Tidy up ----
  container.querySelectorAll("b, strong, i, em, u").forEach(el => {
    if (!el.hasChildNodes() || (el.textContent === "" && !el.querySelector("br"))) el.remove();
  });

  Array.from(container.children).forEach(el => {
    // A block holding only spaces is an empty line.
    if (el.textContent.trim() === "" && !el.querySelector("br")) el.textContent = "";
    if (!el.hasChildNodes()) el.appendChild(outDoc.createElement("br"));
  });

  // A lone empty paragraph made from nothing but whitespace or dropped
  // elements isn't content.
  if (container.children.length === 1) {
    const only = container.firstElementChild;
    if (only.childNodes.length === 1 && only.firstChild.nodeName === "BR" && !only.hasAttribute("data-role") && !only.hasAttribute("data-generated")) {
      if (!/<br\s*\/?>/i.test(html)) return "";
    }
  }

  return container.innerHTML;
}

///////////////////////////////////////////////////////////////////////////
//  Function: plainTextOf
//  Inputs: html (any string)
//  Outputs: The text of the HTML after sanitizing it, with one line per
//    block and each <br> as a line break. Used to count words and to check
//    that nothing was lost when tabs are merged.
///////////////////////////////////////////////////////////////////////////
function plainTextOf(html) {
  const clean = sanitizeHtml(html);
  if (!clean) return "";

  const parsed = new DOMParser().parseFromString(clean, "text/html");
  const lines = [];

  Array.from(parsed.body.children).forEach(block => {
    let line = "";
    const read = (node) => {
      if (node.nodeType === 3) line += node.nodeValue;
      else if (node.nodeName === "BR") line += "\n";
      else node.childNodes.forEach(read);
    };
    block.childNodes.forEach(read);
    lines.push(line);
  });

  return lines.join("\n");
}

export { sanitizeHtml, plainTextOf };