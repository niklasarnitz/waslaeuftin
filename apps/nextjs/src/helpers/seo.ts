import type { Metadata } from "next";

export const SITE_URL = "https://waslaeuft.in";

export function movieLabel(movie: {
  name: string;
  tmdbMetadata?: { releaseDate?: string | null } | null;
}) {
  const year = movie.tmdbMetadata?.releaseDate?.slice(0, 4);
  return year && !movie.name.endsWith(`(${year})`)
    ? `${movie.name} (${year})`
    : movie.name;
}

export const listingPath = (
  kind: "city" | "cinema",
  slug: string,
  date?: string | null,
  id?: number,
) =>
  `/${kind}/${encodeURIComponent(slug)}${kind === "cinema" && id ? `/${id}` : ""}${date ? `?date=${encodeURIComponent(date)}` : ""}`;

export function listingId(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value))
    return undefined;
  return Number(value) <= 2147483647 ? Number(value) : undefined;
}

export function listingMetadata(
  path: string,
  hasUpcomingShowings: boolean,
  query: { date?: string; searchQuery?: string; movieId?: string },
): Metadata {
  return {
    alternates: { canonical: path },
    robots: {
      index:
        hasUpcomingShowings &&
        !query.date &&
        !query.searchQuery &&
        !query.movieId,
      follow: true,
    },
  };
}
