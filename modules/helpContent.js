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
    title: "The Editor",
    steps: [
      SAMPLE,
      "Type your essay in the middle. Use B, I, and U to make selected text bold, italic, or underlined, and the Pageless and Page buttons to change how the editor looks.",
      "Your work saves by itself a few seconds after you stop typing. Press Save to save right now, and use the Home button to leave.",
      "Press Export to download your essay as a Word file or save it as a PDF. Format it first to get your style's header or title page."
    ]
  },
  outline: {
    title: "The Outline Tab",
    steps: [
      "Press Add Template and choose one of your templates. It is copied into this document, and you can have one template per document.",
      "Open each section and fill in the boxes with your own ideas. Gray text under a label tells you what to write. Boxes marked optional can be skipped.",
      "When your outline is ready, press Apply to Document. Each section becomes its own tab in the left sidebar, and any text you already wrote moves to a Draft tab.",
      "You can change or remove the template until you press Apply to Document. Your answers save with your document."
    ]
  },
  sidebar: {
    title: "The Left Sidebar",
    steps: [
      "After you apply your outline, this sidebar lists one tab for each section. Pick a tab to write that part of your essay in the middle.",
      "Each tab shows its Purpose and the Points to cover that you wrote in your outline. Add Directly From Outline puts your own points into the tab at your cursor, and Undo takes them back out.",
      "Add Transition suggests an example sentence that links one tab to the next. It is only an example: rewrite it in your own words.",
      "When every part is written, press Progress to Revision Stage to combine the tabs into one document. Return to tabs undoes that, but edits you made since will be lost.",
      "In the revision stage this sidebar holds Argument analysis (it isn't offered for personal narratives or lab reports). Press Analyze My Argument. It reads your essay and lists up to six problems that weaken your argument, such as a gap in the reasoning, a claim with no support, or two parts that disagree. It may find none, and that is a good result.",
      "Open a finding to see why it matters, the passage it is about, and questions to ask yourself. Show in essay scrolls to the passage and highlights it for a few seconds. The highlight is never part of your essay. The analysis asks questions and never rewrites your work.",
      "Resolve a finding once you have dealt with it, or Dismiss one you disagree with. Both go under their own headings and can be restored, and neither comes back when you analyze again. The Automatic checks need no AI: they look at your citations, quotations, and reference list, and update as you write.",
      "A long essay is read in sections, and Stop pauses it. Check the rest carries on where it stopped. If you edit a passage a finding points to, it is marked Text changed, and analyzing again brings it up to date."
    ]
  },
  format: {
    title: "The Format Tab",
    steps: [
      "Choose a style: MLA 9, APA 7, Chicago, or Harvard. Then fill in your Document details. Only the boxes that style needs are shown, and they become your header or title page.",
      "Press Format. The app works out which lines are your title, headings, block quotes, and reference list, then sets the fonts, spacing, indents, and a header or title page. Your words stay as you wrote them. The AI is only asked about short lines it can't tell apart, such as a heading and a short sentence.",
      "Read What changed, under the buttons. Yellow notes tell you what to check, such as a missing detail or references that aren't in alphabetical order.",
      "Once your essay is formatted, choosing another style restyles it at once. Press Format again after you add new headings or change your details.",
      "Undo format puts your essay back as it was before the last format. Press it again to go back one step further. If you have edited since, it asks first, because those edits would be lost.",
      "If you have outline tabs, press Progress to Revision Stage first. Format is switched off while your essay is in separate tabs."
    ]
  },
  material: {
    title: "The Material Tab",
    steps: [
      "Press Add source files and choose the articles or readings you are writing about. You can pick several at once. Only the text of .txt, .pdf, and .docx files is read, so images and maps are left out.",
      "Each source shows a status: Reading, then Indexing, then Ready. Indexing is what lets the quote finder search a source by meaning, and it takes a moment. If it says Index failed, press Retry.",
      "Click a source's name to read it here. Use Previous and Next, jump to a page, or search for a word. Press Back to return to your list.",
      "Rename changes a source's name, and Remove deletes the source and its search data. A source marked From template came with your template."
    ]
  },
  citations: {
    title: "The Citations Tab",
    steps: [
      "Citation generator: paste a link to a web page, an article, or a journal article (a DOI works too), choose a style, and press Make Citation. The app reads the source's own details and builds the citation in MLA, APA, Chicago, or Harvard. Changing the style re-formats it instantly.",
      "Read the notes under the citation. They tell you what couldn't be found, and which details an AI suggested and you should check against the source. Press Edit details to fix or fill in anything, and the citation updates as you type. If a site can't be read, a blank form opens for you to fill in by hand.",
      "In-text citation: the same link gives you the short form to put in your sentence, such as (Smith 45) or (Smith, 2020, p. 5). Add a page or paragraph if you have one. Chicago uses footnotes instead of parentheses, so it gives you a short footnote.",
      "Quote finder: describe what a quote says in your own words and press Find Quote. It searches the sources in your Material tab, and the words it gives back are copied exactly from your source. Copy puts a quote on your clipboard, and Show in source opens it on its page."
    ]
  },
  wizard: {
    title: "Making a Template",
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