import { env } from "@waslaeuftin/env";
import { tmdbQueue } from "@waslaeuftin/helpers/tmdb/tmdbQueue";
import { TmdbMovieDetailsResponse } from "@waslaeuftin/types/TmdbMovieDetailsResponse";

// ─── TMDB metadata & cover helpers ──────────────────────────────────────────
export const fetchTmdbMovieDetails = async (
  tmdbId: number,
): Promise<TmdbMovieDetailsResponse> => {
  const detailsUrl = new URL(`https://api.themoviedb.org/3/movie/${tmdbId}`);
  detailsUrl.searchParams.set("api_key", env.TMDB_API_KEY);
  detailsUrl.searchParams.set("language", "de-DE");
  detailsUrl.searchParams.set(
    "append_to_response",
    "videos,release_dates,credits,keywords,recommendations,similar",
  );

  const response = await tmdbQueue.run(() =>
    fetch(detailsUrl, { headers: { Accept: "application/json" } }),
  );

  if (!response.ok) {
    throw new Error(
      `TMDB details fetch failed (${response.status}) for movie ${tmdbId}`,
    );
  }

  return (await response.json()) as TmdbMovieDetailsResponse;
};
