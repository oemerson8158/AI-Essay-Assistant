///////////////////////////////////////////////////////////////////////////
// pageView.js
//  Pageless / Page toggle, remembered per device. This sets classes and editor.css
//  draws. Page break guides are approximate and hidden when the pane is narrower
//  than a sheet (is-narrow).
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const SHEET_WIDTH_PX = 816;                 // 8.5 in at 96 px per inch
const NARROW_BELOW_PX = SHEET_WIDTH_PX + 32; // a sheet plus a little room each side
const MODES = ["pageless", "page"];
const DEFAULT_KEY = "essayAssistant.pageMode";

const NOTE_NORMAL = "Page guides are approximate; final page breaks appear in exports.";
const NOTE_NARROW = "This pane is narrower than a page, so the page is shrunk to fit and the page guides are hidden. Final page breaks appear in exports.";

///////////////////////////////////////////////////////////////////////////
//  Function: createPageView
//  Inputs: { scroll (the scrolling element), note (a paragraph for the
//    note), storageKey, storage, measureWidth (a function returning the
//    pane's width; default: scroll.clientWidth), onChange(mode) }
//  Outputs: { getMode, setMode, refresh, destroy }
///////////////////////////////////////////////////////////////////////////
function createPageView({
  scroll,
  note,
  storageKey = DEFAULT_KEY,
  storage = (typeof localStorage !== "undefined" ? localStorage : null),
  measureWidth = () => scroll.clientWidth,
  onChange = () => {}
}) {
  let mode = "pageless";

  try {
    const saved = storage && storage.getItem(storageKey);
    if (MODES.includes(saved)) mode = saved;
  } catch {
    // storage can be blocked (private browsing); the default is fine
  }

  ///////////////////////////////////////////////////////////////////////////
  //  Function: apply
  //  Inputs: None
  //  Outputs: Sets the classes and the note for the current mode and width
  ///////////////////////////////////////////////////////////////////////////
  function apply() {
    const width = measureWidth();
    const narrow = mode === "page" && width > 0 && width < NARROW_BELOW_PX;

    scroll.classList.toggle("ed-pageless", mode === "pageless");
    scroll.classList.toggle("ed-page", mode === "page");
    scroll.classList.toggle("is-narrow", narrow);

    if (note) {
      note.hidden = mode !== "page";
      note.textContent = mode !== "page" ? "" : (narrow ? NOTE_NARROW : NOTE_NORMAL);
    }
  }

  let observer = null;
  const onResize = () => apply();

  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(onResize);
    observer.observe(scroll);
  } else if (typeof window !== "undefined") {
    window.addEventListener("resize", onResize);
  }

  apply();

  return {
    getMode: () => mode,

    setMode(next) {
      if (!MODES.includes(next) || next === mode) return;
      mode = next;
      try {
        if (storage) storage.setItem(storageKey, mode);
      } catch {
        // not remembered, but still works
      }
      apply();
      onChange(mode);
    },

    refresh: apply,

    destroy() {
      if (observer) observer.disconnect();
      else if (typeof window !== "undefined") window.removeEventListener("resize", onResize);
    }
  };
}

export { createPageView, SHEET_WIDTH_PX, NARROW_BELOW_PX, NOTE_NORMAL, NOTE_NARROW };