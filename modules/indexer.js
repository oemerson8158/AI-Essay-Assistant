///////////////////////////////////////////////////////////////////////////
// indexer.js
//  Builds a source's search index for the quote finder (Build Plan 7.4):
//  cut the pages into chunks, turn each chunk into a vector with /embed, and
//  save the vectors 100 to a Firestore document.
//
//  Chunks are cut in a fixed order, so the chunk at position i always belongs
//  to saved group floor(i / 100). That is what makes indexing resumable: if
//  the tab closes or a request fails halfway, the groups already saved are
//  checked (right model, right positions) and kept, and only the missing
//  groups are embedded again. Nothing is half-trusted: a group is reused
//  only if every one of its items matches the chunk planned for that
//  position.
//
//  Embedding runs at most two requests at a time (the plan's limit). Workers
//  AI isn't charged against the Groq budget, so this doesn't use the shared
//  AI queue in api.js.
//
//  The source's indexStatus moves pending -> indexing -> ready, or to
//  failed. A tab that closes mid-index leaves "indexing" behind, which the
//  Material tab shows as an interrupted index with a Retry button.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { chunkSource, chunkText, CHUNKING_VERSION } from "./chunking.js";
import { embedTexts } from "./api.js";
import { loadVectorGroups, saveVectorGroup, setIndexState } from "./sourceStore.js";

// Keep in sync with EMBEDDING_TAG in worker.js. A source indexed under any
// other tag (or chunking version) needs indexing again.
const EMBEDDING_TAG = "@cf/baai/bge-base-en-v1.5#cls";

const VECTORS_PER_GROUP = 100;
const EMBED_BATCH_SIZE = 32;
const EMBED_CONCURRENCY = 2;

///////////////////////////////////////////////////////////////////////////
//  Function: needsIndexing
//  Inputs: source (a source's metadata)
//  Outputs: true if it has no usable index: never indexed, indexed with a
//    different model or chunking, or not "ready"
///////////////////////////////////////////////////////////////////////////
function needsIndexing(source) {
  if (!source) return false;
  if (source.indexStatus !== "ready") return true;
  return source.embeddingModel !== EMBEDDING_TAG || source.chunkingVersion !== CHUNKING_VERSION;
}

///////////////////////////////////////////////////////////////////////////
//  Function: isUsable
//  Inputs: source
//  Outputs: true if the quote finder can search this source right now
///////////////////////////////////////////////////////////////////////////
function isUsable(source) {
  return !!source && source.indexStatus === "ready" && !needsIndexing(source);
}

///////////////////////////////////////////////////////////////////////////
//  Function: groupIsGood
//  Inputs: group (a saved group), n, chunks (the full plan)
//  Outputs: true if the saved group has the right model and exactly the
//    items planned for group n, each with a vector
///////////////////////////////////////////////////////////////////////////
function groupIsGood(group, n, chunks) {
  if (!group || group.model !== EMBEDDING_TAG || !Array.isArray(group.items)) return false;
  const planned = chunks.slice(n * VECTORS_PER_GROUP, (n + 1) * VECTORS_PER_GROUP);
  if (group.items.length !== planned.length) return false;
  return planned.every((c, i) => {
    const item = group.items[i];
    return item && item.p === c.p && item.s === c.s && item.e === c.e && typeof item.v === "string" && item.v.length > 0;
  });
}

///////////////////////////////////////////////////////////////////////////
//  Function: runPool
//  Inputs: count, limit, task(i) — an async function that returns
//    { ok: true } or a failure object
//  Outputs: Promise — the first failure object, or null if every task
//    succeeded. At most `limit` tasks run at once, and no new one starts
//    after a failure.
///////////////////////////////////////////////////////////////////////////
async function runPool(count, limit, task) {
  let next = 0;
  let failure = null;

  const runners = Array.from({ length: Math.min(limit, count) }, async () => {
    while (!failure) {
      const i = next++;
      if (i >= count) return;
      const result = await task(i);
      if (!result.ok) { failure = result; return; }
    }
  });

  await Promise.all(runners);
  return failure;
}

///////////////////////////////////////////////////////////////////////////
//  Function: indexSource
//  Inputs: options
//    parentKind (default "document"), parentId, sourceId
//    pages — [{ index, label, text }], the source's pages
//    onProgress({ done, total }) — chunks embedded so far
//    isStale(), shouldStop() — as in api.js
//    setStatus(text)
//    deps — { embed, loadGroups, saveGroup, setState } for tests; defaults
//      are the real ones
//  Outputs: Promise of one of
//    { ok: true, chunkCount }
//    { ok: false, cancelled: true }   — stopped; the saved status is left
//                                        alone (a stop for removal deletes
//                                        the source anyway)
//    { ok: false, message }           — failed; the source is marked "failed"
//  Summary: Indexes one source, resuming from any groups already saved.
///////////////////////////////////////////////////////////////////////////
async function indexSource({
  parentKind = "document",
  parentId,
  sourceId,
  pages,
  onProgress = () => {},
  isStale = () => false,
  shouldStop = () => false,
  setStatus = () => {},
  deps = {}
}) {
  const embed = deps.embed || embedTexts;
  const loadGroups = deps.loadGroups || loadVectorGroups;
  const saveGroup = deps.saveGroup || saveVectorGroup;
  const setState = deps.setState || setIndexState;

  const stopped = () => isStale() || shouldStop();
  const markFailed = async () => {
    try {
      await setState(parentKind, parentId, sourceId, { indexStatus: "failed" });
    } catch (err) {
      console.error("INDEX: couldn't mark the source as failed:", err);
    }
  };

  const chunks = chunkSource(pages);
  const pageText = new Map(pages.map(p => [p.index, p.text]));
  const groupCount = Math.ceil(chunks.length / VECTORS_PER_GROUP);

  try {
    await setState(parentKind, parentId, sourceId, {
      indexStatus: "indexing",
      chunkCount: chunks.length,
      chunkingVersion: CHUNKING_VERSION
    });

    const saved = new Map((await loadGroups(parentKind, parentId, sourceId)).map(g => [g.n, g]));
    let done = 0;
    const missing = [];

    for (let n = 0; n < groupCount; n++) {
      if (groupIsGood(saved.get(n), n, chunks)) {
        done += saved.get(n).items.length;
      } else {
        missing.push(n);
      }
    }
    onProgress({ done, total: chunks.length });

    for (const n of missing) {
      if (stopped()) return { ok: false, cancelled: true };

      const groupChunks = chunks.slice(n * VECTORS_PER_GROUP, (n + 1) * VECTORS_PER_GROUP);
      const batches = [];
      for (let i = 0; i < groupChunks.length; i += EMBED_BATCH_SIZE) batches.push(groupChunks.slice(i, i + EMBED_BATCH_SIZE));

      const vectorsByBatch = new Array(batches.length);
      const failure = await runPool(batches.length, EMBED_CONCURRENCY, async (b) => {
        if (stopped()) return { ok: false, cancelled: true };
        const texts = batches[b].map(c => chunkText(pageText.get(c.p) || "", c));
        const result = await embed({ texts, kind: "passage", setStatus, isStale, shouldStop });
        if (!result.ok) return result;
        if (result.model !== EMBEDDING_TAG) {
          return { ok: false, message: "The search service has changed since this app was loaded. Refresh the page and try again." };
        }
        vectorsByBatch[b] = result.vectors;
        done += batches[b].length;
        onProgress({ done, total: chunks.length });
        return { ok: true };
      });

      if (failure) {
        if (failure.cancelled) return { ok: false, cancelled: true };
        await markFailed();
        return { ok: false, message: failure.message || "Indexing failed. Try again." };
      }
      if (stopped()) return { ok: false, cancelled: true };

      const vectors = vectorsByBatch.flat();
      const items = groupChunks.map((c, i) => ({ p: c.p, s: c.s, e: c.e, v: vectors[i] }));
      await saveGroup(parentKind, parentId, sourceId, n, items, EMBEDDING_TAG);
    }

    if (stopped()) return { ok: false, cancelled: true };

    await setState(parentKind, parentId, sourceId, {
      indexStatus: "ready",
      embeddingModel: EMBEDDING_TAG,
      chunkCount: chunks.length,
      chunkingVersion: CHUNKING_VERSION
    });
    return { ok: true, chunkCount: chunks.length };
  } catch (err) {
    console.error("INDEX: indexing failed:", err);
    await markFailed();
    return { ok: false, message: "Couldn't save the search index. Check your connection and try again." };
  }
}

export {
  indexSource,
  needsIndexing,
  isUsable,
  EMBEDDING_TAG,
  VECTORS_PER_GROUP,
  EMBED_BATCH_SIZE,
  EMBED_CONCURRENCY
};