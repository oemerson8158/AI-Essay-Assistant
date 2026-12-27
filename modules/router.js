///////////////////////////////////////////////////////////////////////////
// router.js
//  Shows one top-level screen at a time: loading, login, home, wizard,
//  template-editor, or editor.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { state, setState, emit, EVENTS } from "./state.js";

// Screen name -> container id and display value.
const SCREENS = {
  loading: { id: "loading-screen", display: "flex" },
  login: { id: "login-screen", display: "flex" },
  home: { id: "home-screen", display: "block" },
  wizard: { id: "wizard-screen", display: "block" },
  "template-editor": { id: "template-editor-screen", display: "block" },
  editor: { id: "editor-screen", display: "flex" }
};

///////////////////////////////////////////////////////////////////////////
//  Function: showScreen
//  Inputs: screenName — a key of SCREENS
//  Outputs: Shows that screen, hides the others, records it in
//    state.currentScreen, and emits "screen:changed" ({ from, to }) if the
//    screen actually changed
///////////////////////////////////////////////////////////////////////////
function showScreen(screenName) {
  if (!SCREENS[screenName]) {
    console.error(`ROUTER: unknown screen "${screenName}"`);
    return;
  }

  const from = state.currentScreen;

  Object.entries(SCREENS).forEach(([name, config]) => {
    const el = document.getElementById(config.id);
    if (!el) return;
    el.style.display = name === screenName ? config.display : "none";
  });

  setState({ currentScreen: screenName });
  window.scrollTo(0, 0);

  if (from !== screenName) emit(EVENTS.SCREEN_CHANGED, { from, to: screenName });
}

export { showScreen, SCREENS };