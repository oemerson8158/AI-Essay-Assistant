///////////////////////////////////////////////////////////////////////////
// helpContent.js
//  The wording of every "?" tutorial, as data. help.js registers each entry
//  when it loads. A button opens an entry by carrying its key in a
//  data-help attribute, for example <button data-help="home">?</button>.
//
//  To add a tutorial: add an entry below, then give a button the matching
//  data-help key. To change a tutorial's wording: edit it here.
//
//  Phase 1 has one sample entry so the popup can be tested. Phase 12 (step
//  12.1) writes the real content for Home, the template wizard, Outline,
//  Format, Material, Citations, and the left sidebar.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const SAMPLE = "This is a sample tutorial. Real step-by-step help is written in Phase 12.";

const HELP_CONTENT = {
  editor: {
    title: "The editor",
    steps: [
      SAMPLE,
      "Type your essay in the middle. Use B, I, and U to make selected text bold, italic, or underlined, and the Pageless and Page buttons to change how the editor looks.",
      "Your work saves by itself a few seconds after you stop typing. Press Save to save right now, and use the Home button to leave."
    ]
  },
  outline: {
    title: "The Outline tab",
    steps: [
      "Press Add Template and choose one of your templates. It is copied into this document, and you can have one template per document.",
      "Open each section and fill in the boxes with your own ideas. Gray text under a label tells you what to write. Boxes marked optional can be skipped.",
      "When your outline is ready, press Apply to Document. Each section becomes its own tab in the left sidebar, and any text you already wrote moves to a Draft tab.",
      "You can change or remove the template until you press Apply to Document. Your answers save with your document."
    ]
  },
  sidebar: {
    title: "The left sidebar",
    steps: [
      "After you apply your outline, this sidebar lists one tab for each section. Pick a tab to write that part of your essay in the middle.",
      "Each tab shows its Purpose and the Points to cover that you wrote in your outline. Add Directly From Outline puts your own points into the tab at your cursor, and Undo takes them back out.",
      "Add Transition suggests an example sentence that links one tab to the next. It is only an example: rewrite it in your own words.",
      "When every part is written, press Progress to Revision Stage to combine the tabs into one document. Return to tabs undoes that, but edits you made since will be lost."
    ]
  },
  format: {
    title: "The Format tab",
    steps: [SAMPLE, "The Format tab is built in Phase 9."]
  },
  material: {
    title: "The Material tab",
    steps: [
      "Press Add source files and choose the articles or readings you are writing about. You can pick several at once. Only the text of .txt, .pdf, and .docx files is read, so images and maps are left out.",
      "Each source shows a status: Reading, then Indexing, then Ready. Indexing is what lets the quote finder search a source by meaning, and it takes a moment. If it says Index failed, press Retry.",
      "Click a source's name to read it here. Use Previous and Next, jump to a page, or search for a word. Press Back to return to your list.",
      "Rename changes a source's name, and Remove deletes the source and its search data. A source marked From template came with your template."
    ]
  },
  citations: {
    title: "The Citations tab",
    steps: [
      "The quote finder searches the sources in your Material tab. Describe what the quote says in your own words, for example, a statistic about phone use in class, and press Find Quote.",
      "The words you get back are copied exactly from your source, and the app checks that before it shows them. If it can't find a match, it says so rather than guessing.",
      "Copy puts the quote on your clipboard. Show in source opens the source on that page with the quote marked, so you can check the context before you use it.",
      "The citation generator is added in a later phase."
    ]
  },
  wizard: {
    title: "Making a template",
    steps: [
      "This is a sample tutorial. Real step-by-step help is written in Phase 12.",
      "Answer the questions about your writing, or leave them blank. Then choose a theme, or build a custom one from a sample essay.",
      "On the review screen you can rename sections, change what each part asks you to write, duplicate, remove, or move sections, then save."
    ]
  },
  home: {
    title: "Home",
    steps: [
      "This is a sample tutorial. Real step-by-step help for each part of the app is written in Phase 12.",
      "Use the numbered buttons below to jump to a step, or Next and Back to move one at a time.",
      "Click “View all steps” to see every step at once. Press Escape, click outside this box, or click Done to close it."
    ]
  }
};

export { HELP_CONTENT };