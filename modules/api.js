///////////////////////////////////////////////////////////////////////////
// api.js
//  The only place the app calls the AI worker. Requests carry the user's Firebase
//  ID token and pass through ensureAiNotice() first.
//
//  The AI has a per-minute token limit, so long texts are cut into sections
//  (splitIntoSections) and sent one at a time through a shared queue
//  (requestWithRetry) that waits out the limit.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { getIdToken } from "./firebase.js";

// This app's worker: <worker name>.<your workers.dev subdomain>. Check it
// matches the Cloudflare dashboard.
const WORKER_BASE_URL = "https://essay-assistant-worker.oemerson8158.workers.dev";

const REQUEST_TIMEOUT_MS = 90000;   // a request with no answer by now is given up on
const MAX_ATTEMPTS_PER_SECTION = 3;
const MAX_WAIT_SECONDS = 90;        // longest single wait for the rate limit that we'll sit through
const MAX_RATE_LIMIT_WAITS = 6;     // rate-limit waits one section allows before giving up

///////////////////////////////////////////////////////////////////////////
//  Function: ensureAiNotice
//  Inputs: None
//  Outputs: Promise<boolean> — true if the AI call may go ahead
//  Summary: Hook for a future consent notice, since every AI call passes
//    through here. For now it always allows the call. A real version would ask
//    once, store users/{uid}.aiNoticeAcceptedAt, and resolve false on decline.
///////////////////////////////////////////////////////////////////////////
async function ensureAiNotice() {
  return true;
}

///////////////////////////////////////////////////////////////////////////
// Calling the worker
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: postOnce
//  Inputs: path (worker route), body (JSON-serializable), token (or null)
//  Outputs: Promise<Response> — the raw fetch response
//  Summary: Aborts after REQUEST_TIMEOUT_MS so a stuck request can't block
//    the queue.
///////////////////////////////////////////////////////////////////////////
async function postOnce(path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    return await fetch(`${WORKER_BASE_URL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

///////////////////////////////////////////////////////////////////////////
//  Function: workerFetch
//  Inputs: path (worker route, e.g. "/transition/suggest"), body
//    (JSON-serializable)
//  Outputs: Promise<Response> — the raw fetch response. Rejects with
//    error.code === "ai-notice-declined" if ensureAiNotice() said no.
//  Summary: On a 401 (token expired while the tab sat open), retries once
//    with a fresh token. With no token it still sends, so the worker can
//    explain.
///////////////////////////////////////////////////////////////////////////
async function workerFetch(path, body) {
  if (!(await ensureAiNotice())) {
    const err = new Error("The AI notice was not accepted.");
    err.code = "ai-notice-declined";
    throw err;
  }

  let token = null;
  try {
    token = await getIdToken();
  } catch (err) {
    console.warn("API: couldn't get an ID token:", err);
  }

  const response = await postOnce(path, body, token);
  if (response.status !== 401) return response;

  let freshToken = null;
  try {
    freshToken = await getIdToken(true);
  } catch (err) {
    console.warn("API: couldn't refresh the ID token after a 401:", err);
    return response;
  }

  return postOnce(path, body, freshToken);
}

///////////////////////////////////////////////////////////////////////////
// Splitting a long text into sections
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: splitIntoSections
//  Inputs: items (the pieces of text to split, each with .text), maxChars
//    (the most text one request can carry)
//  Outputs: [{ startIndex, paragraphs: [text, ...], chars }]
//  Summary: Sections are evenly sized, to avoid a tiny last one that still
//    costs a full wait. Items are never split.
///////////////////////////////////////////////////////////////////////////
function splitIntoSections(items, maxChars) {
  const total = items.reduce((n, item) => n + item.text.length, 0);
  const sectionCount = Math.max(1, Math.ceil(total / maxChars));
  const target = total / sectionCount;

  const sections = [];
  let current = null;

  items.forEach((item, index) => {
    const len = item.text.length;
    const startNew =
      !current ||
      (current.paragraphs.length > 0 &&
        (current.chars + len > maxChars ||
          (current.chars >= target && sections.length < sectionCount)));

    if (startNew) {
      current = { startIndex: index, paragraphs: [], chars: 0 };
      sections.push(current);
    }
    current.paragraphs.push(item.text);
    current.chars += len;
  });

  return sections;
}

///////////////////////////////////////////////////////////////////////////
// Sending with waits and retries
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: waitWithCountdown
//  Inputs: seconds, buildText(remaining) -> status string, shouldStop(),
//    setStatus(text)
//  Outputs: Promise<boolean> — false if the student stopped the wait
///////////////////////////////////////////////////////////////////////////
async function waitWithCountdown(seconds, buildText, shouldStop, setStatus) {
  for (let remaining = Math.ceil(seconds); remaining > 0; remaining--) {
    if (shouldStop()) return false;
    setStatus(buildText(remaining));
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  return !shouldStop();
}

///////////////////////////////////////////////////////////////////////////
//  Function: sendWithRetry
//  Inputs:
//    path — worker route, e.g. "/transition/suggest"
//    body — the request body
//    label — name for this request in status text ("Reading section 2 of 4...")
//    isStale() — true if what the request was for is gone (a different
//      document was opened). Default: never.
//    shouldStop() — true if the student pressed Stop (or isStale()). Default:
//      never.
//    setStatus(text) — shows a status line while waiting. Default: nothing.
//    fallbackMessage — shown if the worker gives no message of its own
//  Outputs, one of:
//    { ok: true, data }                            — the worker's JSON
//    { cancelled: true }                           — stopped, or no longer wanted
//    { ok: false, tooLong: true, message? }        — too big to send at all
//    { ok: false, message, retryAfterSeconds? }    — failed; message is fit to show
//  Summary: On the per-minute limit, waits as long as asked (with a
//    countdown) and retries.
///////////////////////////////////////////////////////////////////////////
async function sendWithRetry({
  path,
  body,
  label = "Working...",
  isStale = () => false,
  shouldStop = () => false,
  setStatus = () => {},
  fallbackMessage = "Couldn't reach the AI right now. Try again in a moment."
}) {
  // Rate-limit waits are expected, so they're counted separately and don't
  // use up the request's attempts.
  let rateLimitWaits = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_SECTION; attempt++) {
    if (shouldStop()) return { cancelled: true };

    let response;
    let data;
    try {
      response = await workerFetch(path, body);
      data = await response.json();
    } catch (err) {
      if (err && err.code === "ai-notice-declined") {
        return { ok: false, message: "The AI tools can't be used until the notice is accepted." };
      }
      console.error(`${path}: network error:`, err);
      return {
        ok: false,
        message: err && err.name === "AbortError"
          ? "The server took too long to answer. Try again in a moment."
          : "Couldn't reach the server. Check your connection and try again."
      };
    }

    // What this was for is gone (for example, a different document was opened).
    if (isStale()) return { cancelled: true };

    if (response.ok && !data.error) return { ok: true, data };

    const wait = Number(data.retryAfterSeconds) || 60;
    const willWait =
      data.error === "rate_limited" &&
      rateLimitWaits < MAX_RATE_LIMIT_WAITS &&
      wait <= MAX_WAIT_SECONDS;

    if (willWait) {
      console.info(`${path}: the AI is at its per-minute limit. Waiting ${wait}s, then retrying (wait ${rateLimitWaits + 1} of ${MAX_RATE_LIMIT_WAITS}).`);

      const finished = await waitWithCountdown(
        wait + 1,
        secs => `${label} Waiting ${secs}s for the AI's per-minute limit to reset...`,
        shouldStop,
        setStatus
      );
      if (!finished) return { cancelled: true };
      rateLimitWaits++;
      attempt--;
      continue;
    }

    // Unreadable answers are random rather than a sign the request is bad,
    // so just ask again.
    if (data.error === "unreadable_response" && attempt < MAX_ATTEMPTS_PER_SECTION) {
      console.warn(`${path}: the AI's answer couldn't be read; trying again (attempt ${attempt} of ${MAX_ATTEMPTS_PER_SECTION}).`);
      setStatus(`${label} Retrying...`);
      continue;
    }

    console.error(`${path}: worker error:`, data.error || data);

    // A too-big section is skipped instead of failing the run.
    if (data.error === "too_long") {
      return { ok: false, tooLong: true, message: typeof data.message === "string" ? data.message : undefined };
    }

    return {
      ok: false,
      message: typeof data.message === "string" ? data.message : fallbackMessage,
      // Lets the caller hold off retrying for as long as the worker asked.
      retryAfterSeconds: data.error === "rate_limited" ? wait : undefined
    };
  }

  return { ok: false, message: "The AI stayed busy. Wait a minute and try again." };
}

///////////////////////////////////////////////////////////////////////////
//  Request queue
//  All AI features share one per-minute budget, so requests run one at a time.
//  Stop (or opening another document) still works while one waits.
///////////////////////////////////////////////////////////////////////////

let queueTail = Promise.resolve();
let activeRequests = 0; // running + waiting

///////////////////////////////////////////////////////////////////////////
//  Function: waitForTurn
//  Inputs: previous (promise for the request ahead), shouldStop()
//  Outputs: Promise<boolean> — true when it's this request's turn, false if
//    stopped while waiting
///////////////////////////////////////////////////////////////////////////
function waitForTurn(previous, shouldStop) {
  return new Promise(resolve => {
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      resolve(value);
    };
    const poll = setInterval(() => { if (shouldStop()) finish(false); }, 500);
    previous.then(() => finish(true));
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: requestWithRetry
//  Inputs: options — same as sendWithRetry
//  Outputs: Same as sendWithRetry
///////////////////////////////////////////////////////////////////////////
async function requestWithRetry(options) {
  const opts = {
    label: "Working...",
    isStale: () => false,
    shouldStop: () => false,
    setStatus: () => {},
    ...options
  };

  const previous = queueTail;
  let release;
  queueTail = new Promise(resolve => { release = resolve; });

  if (activeRequests > 0) {
    opts.setStatus(`${opts.label} Waiting for another AI task to finish...`);
  }
  activeRequests++;

  try {
    const myTurn = await waitForTurn(previous, opts.shouldStop);
    if (!myTurn) return { cancelled: true };
    return await sendWithRetry(opts);
  } finally {
    activeRequests--;
    // Release the next request only once the one ahead has finished, even
    // if this one gave up while still waiting.
    previous.then(release);
  }
}

///////////////////////////////////////////////////////////////////////////
// Features
///////////////////////////////////////////////////////////////////////////

///////////////////////////////////////////////////////////////////////////
//  Function: suggestTransition
//  Inputs: { fromIdea, toIdea, methodId, setStatus } — methodId is one of
//    "echo", "spatial-temporal", "pivot", "umbrella", "double-agent";
//    setStatus(text) is optional
//  Outputs: Promise of one of
//    { ok: true, suggestion, explanation }
//    { ok: false, message }       — message is fit to show the student
//    { ok: false, cancelled: true }
///////////////////////////////////////////////////////////////////////////
async function suggestTransition({ fromIdea, toIdea, methodId, setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await requestWithRetry({
    path: "/transition/suggest",
    body: { fromIdea, toIdea, methodId },
    label: "Thinking...",
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't suggest a transition right now. Try again in a moment."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.message };

  const { suggestion, explanation } = result.data;
  if (typeof suggestion !== "string" || typeof explanation !== "string") {
    console.error("TRANSITION: invalid worker result format:", result.data);
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }

  return { ok: true, suggestion, explanation };
}

///////////////////////////////////////////////////////////////////////////
//  Function: embedTexts
//  Inputs: { texts (1 to 32 strings), kind ("passage" | "query"),
//    setStatus, isStale, shouldStop }
//  Outputs: Promise of one of
//    { ok: true, vectors: [base64], model }   — one vector per text, in order
//    { ok: false, message }                   — fit to show the student
//    { ok: false, cancelled: true }
//  Summary: Skips the shared queue: embeddings use Workers AI, not the Groq
//    budget. Rate limits are still waited out, and the caller sets
//    concurrency.
///////////////////////////////////////////////////////////////////////////
async function embedTexts({ texts, kind, setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await sendWithRetry({
    path: "/embed",
    body: { texts, kind },
    label: "Indexing...",
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't reach the search service right now. Try again in a moment."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.message || "The search service had a problem. Try again in a moment." };

  const { vectors, model } = result.data;
  if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every(v => typeof v === "string") || typeof model !== "string") {
    console.error("EMBED: invalid worker result format");
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }

  return { ok: true, vectors, model };
}

///////////////////////////////////////////////////////////////////////////
//  Function: pickQuote
//  Inputs: { description, candidates ([string], up to 8), retry (boolean),
//    setStatus, isStale, shouldStop }
//  Outputs: Promise of one of
//    { ok: true, found: true, index, quote }
//    { ok: true, found: false }               — the AI says nothing fits
//    { ok: false, message }
//    { ok: false, cancelled: true }
//  Summary: The answer isn't trusted; quoteSearch.js verifies the quote.
///////////////////////////////////////////////////////////////////////////
async function pickQuote({ description, candidates, retry = false, setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await requestWithRetry({
    path: "/quote/pick",
    body: { description, candidates, retry },
    label: "Finding a quote...",
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't search for a quote right now. Try again in a moment."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.tooLong ? (result.message || "That description is too long. Try a shorter one.") : result.message };

  const data = result.data;
  if (data.found === false) return { ok: true, found: false };
  if (data.found !== true || !Number.isInteger(data.index) || typeof data.quote !== "string") {
    console.error("QUOTE: invalid worker result format");
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }

  return { ok: true, found: true, index: data.index, quote: data.quote };
}

///////////////////////////////////////////////////////////////////////////
//  Function: lookupCitationRequest
//  Inputs: { url (a link or a DOI), setStatus, isStale, shouldStop }
//  Outputs: Promise of one of
//    { ok: true, data }          the worker's answer, not yet checked (use
//                                normalizeLookup in citationLookup.js)
//    { ok: false, message }      fit to show the student
//    { ok: false, cancelled: true }
//  Summary: Queued because the worker may use the AI to fill gaps.
///////////////////////////////////////////////////////////////////////////
async function lookupCitationRequest({ url, setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await requestWithRetry({
    path: "/cite/lookup",
    body: { url },
    label: "Looking up the source...",
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't look that source up right now. Try again in a moment, or fill in the details by hand."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.message };
  if (!result.data || typeof result.data !== "object") {
    console.error("CITE: invalid worker result format");
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }
  return { ok: true, data: result.data };
}

///////////////////////////////////////////////////////////////////////////
//  Function: analyzeFormat
//  Inputs: { style, items (from buildAiItems in formatApply.js, up to 40),
//    setStatus, isStale, shouldStop }
//  Outputs: Promise of one of
//    { ok: true, roles }          roles is { [paragraphIndex]: role }
//    { ok: false, message }       fit to show the student
//    { ok: false, cancelled: true }
//  Summary: formatRoles.js checks the roles again.
///////////////////////////////////////////////////////////////////////////
async function analyzeFormat({ style, items, setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await requestWithRetry({
    path: "/format/analyze",
    body: { style, items },
    label: "Checking your headings...",
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't check your headings right now. Try again in a moment."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.tooLong ? (result.message || "That is too long to check in one go.") : result.message };

  const list = result.data && result.data.roles;
  if (!Array.isArray(list)) {
    console.error("FORMAT: invalid worker result format");
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }

  const roles = {};
  list.forEach(entry => {
    if (entry && Number.isInteger(entry.n) && typeof entry.role === "string") roles[entry.n] = entry.role;
  });
  return { ok: true, roles };
}

///////////////////////////////////////////////////////////////////////////
//  Function: mapArgumentSection
//  Inputs: { paragraphs ([string]), startIndex, setStatus, isStale,
//    shouldStop }
//  Outputs: Promise of one of
//    { ok: true, items }          items is [{ p, kind, quote, note, cited }]
//    { ok: false, message }       fit to show the student
//    { ok: false, cancelled: true }
//  Summary: Pass 1 of argument analysis (at most 6,500 characters per
//    section).
///////////////////////////////////////////////////////////////////////////
async function mapArgumentSection({ paragraphs, startIndex, label = "Reading your essay...", setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await requestWithRetry({
    path: "/argument/map",
    body: { paragraphs, startIndex },
    label,
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't read that part of your essay right now. Try again in a moment."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.message };

  const items = result.data && result.data.items;
  if (!Array.isArray(items)) {
    console.error("ARGUMENT: invalid worker result format (map)");
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }
  return { ok: true, items };
}

///////////////////////////////////////////////////////////////////////////
//  Function: critiqueArgument
//  Inputs: { style, paragraphCount, maps, previous, repeat, setStatus,
//    isStale, shouldStop }
//  Outputs: Promise of one of
//    { ok: true, findings }       findings may be empty: no problems
//    { ok: false, message }
//    { ok: false, cancelled: true }
//  Summary: Pass 2. argumentModel.js verifyFindings checks the findings.
///////////////////////////////////////////////////////////////////////////
async function critiqueArgument({ style, paragraphCount, maps, previous, repeat, label = "Analyzing your argument...", setStatus = () => {}, isStale = () => false, shouldStop = () => false }) {
  const result = await requestWithRetry({
    path: "/argument/critique",
    body: { style, paragraphCount, maps, previous, repeat },
    label,
    setStatus,
    isStale,
    shouldStop,
    fallbackMessage: "Couldn't analyze your argument right now. Try again in a moment."
  });

  if (result.cancelled) return { ok: false, cancelled: true };
  if (!result.ok) return { ok: false, message: result.message };

  const findings = result.data && result.data.findings;
  if (!Array.isArray(findings)) {
    console.error("ARGUMENT: invalid worker result format (critique)");
    return { ok: false, message: "The server sent back something unexpected. Try again." };
  }
  return { ok: true, findings };
}

export {
  workerFetch,
  ensureAiNotice,
  splitIntoSections,
  requestWithRetry,
  sendWithRetry,
  suggestTransition,
  embedTexts,
  pickQuote,
  lookupCitationRequest,
  analyzeFormat,
  mapArgumentSection,
  critiqueArgument,
  WORKER_BASE_URL
};