///////////////////////////////////////////////////////////////////////////
// vectors.js
//  The quote finder's vector math (Build Plan 7.5). No UI, no Firebase.
//
//  The worker sends each embedding as base64 of 768 signed bytes (int8): the
//  unit-length vector scaled by 127 and rounded. That makes a vector 1,024
//  characters instead of about 6,000, so 100 of them fit in one Firestore
//  document. Cosine similarity is nearly unchanged by the rounding.
//
//  A decoded entry is { p, s, e, vec (Int8Array), norm (its length) }, with
//  the length worked out once so a search is one dot product per chunk.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

const DIMENSIONS = 768;

///////////////////////////////////////////////////////////////////////////
//  Function: base64ToInt8
//  Inputs: b64 (base64 text)
//  Outputs: An Int8Array of the decoded bytes, or null if it isn't valid or
//    isn't DIMENSIONS long
///////////////////////////////////////////////////////////////////////////
function base64ToInt8(b64) {
  if (typeof b64 !== "string") return null;
  let binary;
  try {
    binary = atob(b64);
  } catch {
    return null;
  }
  if (binary.length !== DIMENSIONS) return null;

  const out = new Int8Array(DIMENSIONS);
  for (let i = 0; i < DIMENSIONS; i++) {
    const byte = binary.charCodeAt(i);
    out[i] = byte > 127 ? byte - 256 : byte;
  }
  return out;
}

///////////////////////////////////////////////////////////////////////////
//  Function: int8ToBase64
//  Inputs: vec (an Int8Array)
//  Outputs: base64 text. (The worker does this in production; it is here so
//    tests can make vectors without the worker.)
///////////////////////////////////////////////////////////////////////////
function int8ToBase64(vec) {
  let binary = "";
  for (let i = 0; i < vec.length; i++) binary += String.fromCharCode(vec[i] & 0xff);
  return btoa(binary);
}

function lengthOf(vec) {
  let sum = 0;
  for (let i = 0; i < vec.length; i++) sum += vec[i] * vec[i];
  return Math.sqrt(sum);
}

///////////////////////////////////////////////////////////////////////////
//  Function: decodeItems
//  Inputs: items ([{ p, s, e, v }] from a saved vectors group)
//  Outputs: [{ p, s, e, vec, norm }] — entries whose vector is damaged or
//    all zeros are skipped, so one bad entry can't break a search
///////////////////////////////////////////////////////////////////////////
function decodeItems(items) {
  const out = [];
  (Array.isArray(items) ? items : []).forEach(item => {
    if (!item || !Number.isInteger(item.p) || !Number.isInteger(item.s) || !Number.isInteger(item.e)) return;
    const vec = base64ToInt8(item.v);
    if (!vec) return;
    const norm = lengthOf(vec);
    if (norm === 0) return;
    out.push({ p: item.p, s: item.s, e: item.e, vec, norm });
  });
  return out;
}

///////////////////////////////////////////////////////////////////////////
//  Function: cosine
//  Inputs: a, b (decoded entries, or objects with vec and norm)
//  Outputs: Cosine similarity, from -1 to 1
///////////////////////////////////////////////////////////////////////////
function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.vec.length; i++) dot += a.vec[i] * b.vec[i];
  return dot / (a.norm * b.norm);
}

///////////////////////////////////////////////////////////////////////////
//  Function: toQuery
//  Inputs: b64 (the query's vector from the worker)
//  Outputs: { vec, norm }, or null if it is damaged
///////////////////////////////////////////////////////////////////////////
function toQuery(b64) {
  const vec = base64ToInt8(b64);
  if (!vec) return null;
  const norm = lengthOf(vec);
  return norm === 0 ? null : { vec, norm };
}

///////////////////////////////////////////////////////////////////////////
//  Function: topK
//  Inputs: query ({ vec, norm }), pools ([{ sourceId, entries }]), k,
//    minScore
//  Outputs: [{ sourceId, p, s, e, score }] the k best-scoring chunks across
//    every pool with score >= minScore, best first
///////////////////////////////////////////////////////////////////////////
function topK(query, pools, k, minScore = -1) {
  const hits = [];
  pools.forEach(pool => {
    pool.entries.forEach(entry => {
      const score = cosine(query, entry);
      if (score >= minScore) hits.push({ sourceId: pool.sourceId, p: entry.p, s: entry.s, e: entry.e, score });
    });
  });
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, k);
}

///////////////////////////////////////////////////////////////////////////
//  Function: createLoaderCache
//  Inputs: load (async function from a key to a value)
//  Outputs: { get(key), drop(key), clear() }
//  Summary: Remembers what load() returned for each key, and shares a load
//    that is already running, so loading a source's vectors or pages happens
//    once however many features ask for it. A failed load isn't remembered.
///////////////////////////////////////////////////////////////////////////
function createLoaderCache(load) {
  const values = new Map(); // key -> promise

  return {
    get(key) {
      if (!values.has(key)) {
        const promise = Promise.resolve().then(() => load(key));
        values.set(key, promise);
        promise.catch(() => { if (values.get(key) === promise) values.delete(key); });
      }
      return values.get(key);
    },
    drop(key) {
      values.delete(key);
    },
    clear() {
      values.clear();
    }
  };
}

export {
  DIMENSIONS,
  base64ToInt8,
  int8ToBase64,
  decodeItems,
  cosine,
  toQuery,
  topK,
  createLoaderCache
};