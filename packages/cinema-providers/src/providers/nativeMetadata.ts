import { load } from "cheerio";

/** Optional presentation data must never become identity or availability guesses. */
export const plainText = (value: unknown): string | undefined => {
  if (typeof value !== "string" && typeof value !== "number") return;
  const $ = load(String(value));
  $("script, style").remove();
  $("br").replaceWith(" ");
  $("p, div, li").append(" ");
  const text = $.root().text().replace(/\s+/g, " ").trim();
  return text && !["*NULL*", "- keine Angabe -", "TBA"].includes(text)
    ? text
    : undefined;
};

export const httpsMedia = (
  value: unknown,
  base: string,
): string | undefined => {
  if (typeof value !== "string" || !value.trim()) return;
  try {
    const url = new URL(value.trim(), base);
    if (url.protocol === "https:" && !url.username && !url.password)
      return url.href;
  } catch {
    // Missing or malformed optional artwork must not invalidate a programme.
  }
};

export const youtubeId = (value: unknown): string | undefined => {
  if (typeof value !== "string") return;
  if (/^[\w-]{11}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return;
    const host = url.hostname.replace(/^www\./, "");
    const id =
      host === "youtu.be"
        ? url.pathname.slice(1)
        : ["youtube.com", "youtube-nocookie.com"].includes(host)
          ? url.pathname === "/watch"
            ? url.searchParams.get("v")
            : /^\/embed\/([\w-]+)$/.exec(url.pathname)?.[1]
          : undefined;
    return id && /^[\w-]{11}$/.test(id) ? id : undefined;
  } catch {
    return;
  }
};

export const creditNames = (value: unknown): string[] | undefined => {
  const names = (
    Array.isArray(value)
      ? value
      : typeof value === "string"
        ? value.split(",")
        : []
  )
    .map(plainText)
    .filter((name): name is string => !!name);
  return names.length ? [...new Set(names)] : undefined;
};

export const movieFallback = (
  input: {
    overview?: unknown;
    posterUrl?: unknown;
    trailerUrl?: unknown;
    genres?: unknown;
    certification?: unknown;
  },
  base: string,
): Record<string, string> => {
  const genres = Array.isArray(input.genres)
    ? input.genres.map(plainText).filter(Boolean).join(", ")
    : plainText(input.genres);
  return Object.fromEntries(
    Object.entries({
      overview: plainText(input.overview),
      posterUrl: httpsMedia(input.posterUrl, base),
      trailerUrl: httpsMedia(input.trailerUrl, base),
      genres: genres || undefined,
      certification: plainText(input.certification),
    }).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
};
