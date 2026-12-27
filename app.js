///////////////////////////////////////////////////////////////////////////
// app.js
//  Entry point. Wires the screens together and picks one based on sign-in state.
//  State and events live in modules/state.js, so modules never import this file.
//
//  Startup is noisy on purpose: each step logs "APP:", failures show on the
//  loading screen, and Firebase is asked directly if its sign-in listener is slow.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { onAuthChange, auth } from "./modules/firebase.js";
import { state, setState, on, emit, EVENTS } from "./modules/state.js";
import { showScreen } from "./modules/router.js";
import "./modules/help.js"; // registers the "?" popup's listeners
import { initLogin, resetLoginForm } from "./modules/login.js";
import { initHome, loadHome } from "./modules/home.js";
import { initWizard } from "./modules/wizard.js";
import { initTemplateEditor } from "./modules/templateEditor.js";
import { initEditor } from "./modules/editorShell.js";

// If Firebase's listener hasn't reported by now, ask Firebase directly.
const AUTH_FALLBACK_MS = 8000;

const log = (...args) => console.log("APP:", ...args);

log("app.js started");

///////////////////////////////////////////////////////////////////////////
//  Function: reportStartupError
//  Inputs: err (anything thrown)
//  Outputs: Logs it, and while the loading screen is still up, shows it
//    there so a failure is never silent
///////////////////////////////////////////////////////////////////////////
function reportStartupError(err) {
  console.error("APP: startup problem:", err);

  const loading = document.getElementById("loading-screen");
  const text = document.getElementById("loading-text");
  if (loading && text && loading.style.display !== "none") {
    text.textContent = `The app couldn't start: ${(err && err.message) || err}`;
  }
}

///////////////////////////////////////////////////////////////////////////
//  Wiring the screens
//  Each is wrapped separately, so one failure doesn't stop login from working.
///////////////////////////////////////////////////////////////////////////

[
  ["login", initLogin],
  ["home", initHome],
  ["template wizard", initWizard],
  ["template editor", initTemplateEditor],
  ["editor", initEditor]
].forEach(([name, init]) => {
  try {
    init();
    log(`${name} wired`);
  } catch (err) {
    reportStartupError(new Error(`Couldn't set up the ${name} screen: ${err && err.message}`));
  }
});

///////////////////////////////////////////////////////////////////////////
//  Going home
//  Any screen can ask for Home by emitting HOME_REQUESTED.
///////////////////////////////////////////////////////////////////////////

// detail is optional: { view: "templates" | "documents" } picks the list.
on(EVENTS.HOME_REQUESTED, (detail) => {
  if (!state.currentUser) return;
  showScreen("home");
  loadHome(detail && detail.view);
});

///////////////////////////////////////////////////////////////////////////
//  Auth state
//  Picks the screen on load, sign-in, and sign-out. The loading screen stays until
//  Firebase answers, so a signed-in student never sees the login form flash.
///////////////////////////////////////////////////////////////////////////

let authReported = false; // true once handleAuth has run at least once

///////////////////////////////////////////////////////////////////////////
//  Function: handleAuth
//  Inputs: user (the Firebase user, or null)
//  Outputs: Records who is signed in, tells the other modules, and shows
//    Home or the login screen
//  Summary: Errors still show the login screen, so the app never sticks on
//    "Loading…".
///////////////////////////////////////////////////////////////////////////
function handleAuth(user) {
  authReported = true;
  log("sign-in state received:", user ? (user.email || user.uid) : "signed out");

  try {
    const previousUid = state.currentUser ? state.currentUser.uid : null;
    const nextUid = user ? user.uid : null;

    setState({ currentUser: user });

    // A different person (or nobody) is now signed in: forget what was open.
    if (previousUid !== nextUid) {
      setState({ currentTemplateId: null, currentDocId: null });
    }

    resetLoginForm();

    // Lets modules stop running work and clear their screens.
    emit(EVENTS.AUTH_CHANGED, user);

    if (user) {
      showScreen("home");
      loadHome();
      log("showing home");
    } else {
      showScreen("login");
      log("showing login");
    }
  } catch (err) {
    reportStartupError(err);
    try {
      showScreen("login");
    } catch {
    }
  }
}

onAuthChange(handleAuth);
log("waiting for Firebase's sign-in state");

// If the auth listener hasn't answered by now, ask Firebase directly.
setTimeout(async () => {
  if (authReported) return;

  console.warn(`APP: Firebase's listener hasn't reported after ${AUTH_FALLBACK_MS / 1000}s. Asking Firebase directly.`);
  try {
    await auth.authStateReady();
  } catch (err) {
    reportStartupError(err);
    return;
  }
  if (!authReported) handleAuth(auth.currentUser);
}, AUTH_FALLBACK_MS);