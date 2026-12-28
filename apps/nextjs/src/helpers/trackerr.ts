import type { SavedMovie, SyncQueue } from "@waslaeuftin/hooks/useWatchlist";
import {
  isSavedMovie,
  readWatchlist,
  storeWatchlist,
} from "@waslaeuftin/hooks/useWatchlist";

export function connectionId() {
  try {
    return document.cookie.match(
      /(?:^|; )trackerr_connection=([a-f0-9-]{36})(?:;|$)/i,
    )?.[1];
  } catch {
    return undefined;
  }
}

export function trackerrRequest(
  action: "start" | "sync" | "disconnect",
  body?: SyncQueue,
) {
  return fetch(`/api/trackerr/${action}`, {
    method: "POST",
    headers: { "x-watchlist": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    redirect: "error",
  });
}

/** Only explicit removals cross the network. Never infer a deletion from
 * missing browser storage, missing programme data or a new connection. */
export async function syncWatchlist(id: string) {
  const deferred = new Set<number>();
  while (connectionId() === id) {
    const before = readWatchlist();
    if (before.temporary) throw new Error("Storage unavailable");
    const queue = before.sync?.connectionId === id ? before.sync : undefined;
    const add = queue?.add.filter((i) => !deferred.has(i)).slice(0, 50) ?? [];
    const remove = queue?.remove.slice(0, 50 - add.length) ?? [];
    const response = await trackerrRequest("sync", {
      connectionId: id,
      add,
      remove,
    });
    if (response.status === 401) return "revoked";
    // Trackerr rejects the whole batch when a TMDB movie no longer exists.
    // Retry the other edits now and keep the missing film for a later sync.
    if (response.status === 422) {
      const { tmdbId } = (await response.json()) as { tmdbId: number };
      if (!add.includes(tmdbId)) throw new Error("Unexpected movie ID");
      deferred.add(tmdbId);
      continue;
    }
    if (!response.ok) throw new Error("Sync failed");
    const { movies } = (await response.json()) as { movies: unknown };
    if (
      !Array.isArray(movies) ||
      !movies.every(isSavedMovie) ||
      movies.some((m) => !m.tmdbId)
    )
      throw new Error("Incomplete watchlist");
    if (connectionId() !== id) return "local";
    // Re-read a newer bookmark edit instead of overwriting it with a stale reply.
    if (readWatchlist() !== before) continue;
    const remote = new Map(movies.map((m) => [m.tmdbId, m]));
    const pending: SyncQueue = {
      connectionId: id,
      add: queue
        ? queue.add.filter((i) => !add.includes(i) && !remote.has(i))
        : [
            ...new Set(
              before.movies.flatMap((m) =>
                m.tmdbId && m.tmdbId > 0 && !remote.has(m.tmdbId)
                  ? [m.tmdbId]
                  : [],
              ),
            ),
          ],
      remove: queue?.remove.slice(remove.length) ?? [],
    };
    for (const removed of pending.remove) remote.delete(removed);
    const merged: SavedMovie[] = [];
    const mapped = new Set(movies.map((m) => m.movieId));
    for (const movie of before.movies) {
      if (!movie.tmdbId || movie.tmdbId < 0) {
        if (!mapped.has(movie.movieId)) merged.push(movie);
        continue;
      }
      const match = remote.get(movie.tmdbId);
      if (match) merged.push(match);
      else if (pending.add.includes(movie.tmdbId)) merged.push(movie);
      remote.delete(movie.tmdbId);
    }
    merged.push(...remote.values());
    storeWatchlist(merged, pending);
    if (!pending.add.length && !pending.remove.length) return "synced";
    if (!pending.remove.length && pending.add.every((i) => deferred.has(i)))
      return "failed";
  }
  return "local";
}
