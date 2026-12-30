export const STALE_THRESHOLD_MS = 5 * 60 * 60 * 1000; // 5 hours

// Lets callers (e.g. the tracked nightly runner) observe per-cinema progress of a
// provider fetch without the fetchers knowing about persistence.
export interface ProviderFetchOptions {
  force?: boolean;
}

export type FetchProgressReporter = {
  onCinemasSelected: (total: number) => Promise<void> | void;
  onChunkProcessed: (processed: number, failed: number) => Promise<void> | void;
};

export const isCinemaStale = (lastFetchedAt: Date | null): boolean => {
  if (!lastFetchedAt) return true;
  return Date.now() - lastFetchedAt.getTime() > STALE_THRESHOLD_MS;
};

export const shouldFetchCinema = (
  lastFetchedAt: Date | null,
  options?: ProviderFetchOptions,
): boolean => options?.force === true || isCinemaStale(lastFetchedAt);

/** Stops waiting after the limit, even when the operation ignores its own timeout. */
export const withTimeLimit = async <T>(
  operation: Promise<T>,
  limitMs: number,
  error: Error,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(error), limitMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

export const chunkArray = <T>(items: T[], chunkSize: number): T[][] => {
  if (chunkSize <= 0) {
    throw new Error("chunkSize must be greater than 0");
  }

  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }

  return chunks;
};
