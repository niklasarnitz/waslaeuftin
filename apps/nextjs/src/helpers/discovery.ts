import type { RouterOutputs } from "@waslaeuftin/api";
import type { ProgrammePreferences } from "@waslaeuftin/helpers/programmePreferences";
import type { SavedMovie } from "@waslaeuftin/hooks/useWatchlist";
import {
  createScheduleDate,
  getScreenedPerformance,
  normalizeMovieTitle,
  parseScheduleDate,
  SCHEDULE_TIME_ZONE,
  scheduleDateKey,
  screeningTickets,
} from "@waslaeuftin/core";
import { discoveryLabel } from "@waslaeuftin/helpers/discoveryLanguage";
import {
  matchedLanguage,
  matchesFormat,
} from "@waslaeuftin/helpers/programmePreferences";

type Programme = RouterOutputs["cinemas"]["getDiscovery"];
export const categories = [
  "Alle",
  "Für dich",
  "Kinostarts",
  "Neu vor Ort",
  "Events",
] as const;
export type Category = (typeof categories)[number];

export const discoveryTimeZone = (region: string) =>
  region === "GB"
    ? "Europe/London"
    : region === "IE"
      ? "Europe/Dublin"
      : region === "IT"
        ? "Europe/Rome"
        : region === "DK"
          ? "Europe/Copenhagen"
          : SCHEDULE_TIME_ZONE;

export function discoveryPicks(
  programme: Programme,
  preferences: ProgrammePreferences,
  excluded: Set<number>,
  category: Category,
  now = new Date(),
) {
  return programme
    .flatMap((movie) => {
      const visible = movie.slots.filter(
        (slot) => !excluded.has(slot.cinemaId) && slot.dateTime > now,
      );
      const recent =
        visible.every((slot) => slot.recent) &&
        !movie.prior.some((id) => !excluded.has(id));
      if (category === "Neu vor Ort" && !recent) return [];
      const slots = visible
        .flatMap((slot) => {
          const timeZone = discoveryTimeZone(slot.region);
          const from = scheduleDateKey(
            createScheduleDate(-6, now, timeZone),
            timeZone,
          );
          const through = scheduleDateKey(
            createScheduleDate(6, now, timeZone),
            timeZone,
          );
          const labels = slot.labels ?? [];
          const event =
            !!getScreenedPerformance(slot.rawMovieName) ||
            [slot.rawMovieName, ...labels].some((text) =>
              /\b(?:filmfestival|festival|premiere|preview|sneak(?: preview)?|filmgespräch|live[- ]?übertragung|konzertfilm|sondervorstellung|double feature|met opera)\b/i.test(
                text,
              ),
            );
          if (category === "Events" && !event) return [];
          const release = movie.releases
            ?.filter(
              (r) => r.region === slot.region && parseScheduleDate(r.day),
            )
            .map((r) => r.day)
            .sort()[0];
          const debut =
            release && release >= from && release <= through ? release : null;
          if (category === "Kinostarts" && !debut) return [];
          const showing = {
            id: movie.movieId,
            dateTime: slot.dateTime,
            tags: normalizeMovieTitle(slot.rawMovieName).tags,
            showingAdditionalData: labels,
          };
          const pinned = preferences.pinnedIds.includes(slot.cinemaId);
          const language = matchedLanguage(showing, preferences);
          const format = matchesFormat(showing, preferences)
            ? preferences.format
            : null;
          const soldOut =
            screeningTickets(labels).availability.includes("Ausverkauft");
          const score =
            (pinned ? 3 : 0) + Number(!!language) + Number(!!format);
          return [
            {
              ...slot,
              event,
              debut,
              soldOut,
              score,
              reasons: [pinned ? "Angeheftet" : null, language, format].filter(
                Boolean,
              ),
            },
          ];
        })
        .sort(
          (a, b) =>
            Number(a.soldOut) - Number(b.soldOut) ||
            b.score - a.score ||
            a.dateTime.getTime() - b.dateTime.getTime(),
        );
      const best = slots[0];
      if (!best) return [];
      return [
        { movie, best, recent, cities: [...new Set(slots.map((s) => s.slug))] },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.best.soldOut) - Number(b.best.soldOut) ||
        b.best.score - a.best.score ||
        a.best.dateTime.getTime() - b.best.dateTime.getTime() ||
        a.movie.movieId - b.movie.movieId,
    );
}

export function filmGenres(genres: string | null) {
  return [
    ...new Set(
      genres
        ?.split(",")
        .map((g) => g.trim())
        .filter(Boolean),
    ),
  ];
}

// Only use metadata already in the area programme. No list of saved IDs or
// genre preferences needs to leave the browser for recommendations.
export function recommendations(
  picks: ReturnType<typeof discoveryPicks>,
  movies: SavedMovie[],
  favorites: string[],
  useSaves: boolean,
  english = false,
) {
  const ids = new Set(movies.map((m) => m.movieId));
  const tmdb = new Set(movies.map((m) => m.tmdbId));
  const saved = (movie: Programme[number]) =>
    ids.has(movie.movieId) || (!!movie.tmdbId && tmdb.has(movie.tmdbId));
  const examples = new Map<string, string>();
  if (useSaves) {
    for (const { movie } of picks) {
      if (!saved(movie)) continue;
      for (const genre of filmGenres(movie.genres)) {
        if (!examples.has(genre)) examples.set(genre, movie.name);
      }
    }
  }
  return picks
    .flatMap((pick) => {
      const { movie, best } = pick;
      if (best.soldOut || saved(movie)) return [];
      const genres = filmGenres(movie.genres);
      const explicit = genres.filter((genre) => favorites.includes(genre));
      const shared = genres.find(
        (genre) => examples.has(genre) && !explicit.includes(genre),
      );
      if (!explicit.length && !shared && !best.score) return [];
      const reason = explicit.length
        ? `${english ? "Favourite genre" : "Lieblingsgenre"}: ${explicit.map((genre) => discoveryLabel(genre, english)).join(" · ")}`
        : shared
          ? english
            ? `${discoveryLabel(shared, true)} like “${examples.get(shared)}” on your watchlist`
            : `${shared} wie „${examples.get(shared)}“ auf deiner Merkliste`
          : `${english ? "Your preferences" : "Deine Vorlieben"}: ${best.reasons.map((reason) => discoveryLabel(reason ?? "", english)).join(" · ")}`;
      return [
        { ...pick, reason, affinity: explicit.length ? 2 : shared ? 1 : 0 },
      ];
    })
    .sort((a, b) => b.affinity - a.affinity);
}
