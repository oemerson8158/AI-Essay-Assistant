///////////////////////////////////////////////////////////////////////////
// transitionMethods.js
//  The five transition methods as data (Architecture 7.6; wording from the
//  spec, section 8): the id the worker expects, the name, a definition, how
//  it works, and an example. The info box beside the method dropdown shows
//  the definition, the "how it works" line, and the example.
//
//  The ids must match TRANSITION_METHODS in worker.js.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const TRANSITION_METHODS = Object.freeze([
  {
    id: "echo",
    name: "The Echo Method (Repeating Key Words)",
    definition: "Take a core concept or phrase from the end of the previous paragraph and \u201Cecho\u201D it at the start of the next one to create instant continuity.",
    howItWorks: "Paragraph A ends with X. Paragraph B begins by mentioning X and moving to Y.",
    example: "\u2026This sudden drop in temperature is what scientists refer to as thermal shock. While thermal shock can instantly weaken a material, its long-term effects on structural integrity are even more severe."
  },
  {
    id: "spatial-temporal",
    name: "The Spatial & Temporal Method (Time and Space)",
    definition: "Show the reader when or where the new idea is taking place in relation to the old one. This is crucial for narratives, histories, and step-by-step processes.",
    howItWorks: "Use time markers (meanwhile, hours later, by the following year) or physical markers (across the ocean, at the base of the mountain).",
    example: "The laboratory team spent months trying to replicate the initial results. Three weeks after the project was officially canceled, a breakthrough finally occurred."
  },
  {
    id: "pivot",
    name: "The Pivot Method (Contrast and Opposition)",
    definition: "Alert the reader that your writing is about to take a sharp turn in the opposite direction.",
    howItWorks: "Acknowledge the point you just made, but immediately introduce a counterpoint using words like however, despite, conversely, or on the flip side.",
    example: "Implementing these strict safety protocols successfully cut workplace accidents in half. Despite these clear physical benefits, the new rules severely damaged employee morale."
  },
  {
    id: "umbrella",
    name: "The Umbrella Method (Cause and Effect)",
    definition: "Show how the previous paragraph directly triggered or caused the information in the next paragraph.",
    howItWorks: "Connect the dots explicitly using words like as a result, consequently, therefore, or because of this.",
    example: "The city council repeatedly voted down funding for public park maintenance. Because of this chronic neglect, the downtown green spaces slowly turned into safety hazards."
  },
  {
    id: "double-agent",
    name: "The Double-Agent Method (The Comparison / Addition)",
    definition: "Show the reader that your new point builds upon, scales up, or mirrors the previous point.",
    howItWorks: "Use phrases like similarly, furthermore, not only\u2026 but also, or in the same vein.",
    example: "Not only did the software upgrade fix the stubborn security glitch, but it also cut the application\u2019s overall loading time by a third."
  }
]);

///////////////////////////////////////////////////////////////////////////
//  Function: getTransitionMethod
//  Inputs: id
//  Outputs: The method, or null
///////////////////////////////////////////////////////////////////////////
function getTransitionMethod(id) {
  return TRANSITION_METHODS.find(m => m.id === id) || null;
}

export { TRANSITION_METHODS, getTransitionMethod };