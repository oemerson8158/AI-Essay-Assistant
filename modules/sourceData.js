///////////////////////////////////////////////////////////////////////////
// sourceData.js
//  In-memory cache of source pages and vectors. Call drop(sourceId) after
//  reindexing or removal, and clear() when another document opens.
//
//  Oliver Emerson - 2026
///////////////////////////////////////////////////////////////////////////

import { loadSourcePages, loadVectorGroups } from "./sourceStore.js";
import { decodeItems, createLoaderCache } from "./vectors.js";
import { VECTORS_PER_GROUP, EMBEDDING_TAG } from "./indexer.js";

///////////////////////////////////////////////////////////////////////////
//  Function: createSourceData
//  Inputs: { parentKind (default "document"), getParentId() }
//  Outputs: { pages(sourceId), vectors(source), drop(sourceId), clear() }
//    pages(id)    Promise of [{ index, label, text }]
//    vectors(src) Promise of decoded entries [{ p, s, e, vec, norm }]. Only
//                 the groups the source's chunkCount calls for are used,
//                 and only those made with the current embedding model, so
//                 leftovers from an older index never reach a search.
///////////////////////////////////////////////////////////////////////////
function createSourceData({ parentKind = "document", getParentId }) {
  const pageCache = createLoaderCache(sourceId => loadSourcePages(parentKind, getParentId(), sourceId));

  // Vectors are cached per source id; the loader looks up its chunk count.
  const sourceInfo = new Map();

  const vectorCache = createLoaderCache(async (id) => {
    const info = sourceInfo.get(id) || { id, chunkCount: 0 };
    const wantedGroups = Math.ceil((info.chunkCount || 0) / VECTORS_PER_GROUP);
    const groups = await loadVectorGroups(parentKind, getParentId(), id);
    return groups
      .filter(g => g.n < wantedGroups && g.model === EMBEDDING_TAG)
      .flatMap(g => decodeItems(g.items));
  });

  return {
    pages: sourceId => pageCache.get(sourceId),

    vectors(source) {
      sourceInfo.set(source.id, { id: source.id, chunkCount: source.chunkCount });
      return vectorCache.get(source.id);
    },

    drop(sourceId) {
      pageCache.drop(sourceId);
      vectorCache.drop(sourceId);
      sourceInfo.delete(sourceId);
    },

    clear() {
      pageCache.clear();
      vectorCache.clear();
      sourceInfo.clear();
    }
  };
}

export { createSourceData };