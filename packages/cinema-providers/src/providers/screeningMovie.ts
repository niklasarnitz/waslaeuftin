// Cineplex and Cinfinity share this GraphQL film shape, but not trailer hosts.
export interface ScreeningMovie {
  synopsis?: string | null;
  poster?: string | null;
  genres?: string[] | null;
  ageRating?: string | null;
  youtubeTrailerId?: string | null;
  trailers?: { hostingProvider: string; externalId: string }[] | null;
  actors?: { person?: { fullName?: string | null } | null }[] | null;
}

export const screeningMovieDetails = (movie: ScreeningMovie) => {
  const cast = movie.actors?.flatMap(({ person }) => {
    const name = person?.fullName?.trim();
    return name ? [name] : [];
  });
  const youtubeTrailerIds = [
    ...new Set(
      [
        movie.youtubeTrailerId,
        ...(movie.trailers ?? [])
          .filter((t) => t.hostingProvider === "YOUTUBE")
          .map((t) => t.externalId),
      ].filter(
        (id): id is string => typeof id === "string" && /^[\w-]{11}$/.test(id),
      ),
    ),
  ];
  const trailerUrl = youtubeTrailerIds.length
    ? `https://www.youtube.com/watch?v=${youtubeTrailerIds[0]}`
    : movie.trailers?.find(
        (t) =>
          t.hostingProvider === "BUNNYNET" &&
          t.externalId?.startsWith("https://player.mediadelivery.net/play/"),
      )?.externalId;
  return {
    evidence: {
      ...(cast?.length ? { cast: [...new Set(cast)] } : {}),
      ...(youtubeTrailerIds.length ? { youtubeTrailerIds } : {}),
    },
    fallback: {
      overview: movie.synopsis,
      posterUrl: movie.poster,
      genres: movie.genres?.join(", "),
      certification: movie.ageRating,
      trailerUrl,
    },
  };
};
