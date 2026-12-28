import type {
  ListingCinemaEntry,
  ListingMovieCard,
  ListingShowing,
} from "@waslaeuftin/core";
import { isShowingMatchingFilters } from "@waslaeuftin/core";

export const FORMATS = [
  "any",
  "2D",
  "3D",
  "IMAX",
  "Atmos",
  "70mm/35mm",
  "4K",
  "Laser",
  "HFR",
  "4DX",
  "ScreenX",
  "D-BOX",
  "Dolby Cinema",
  "Dolby Vision",
  "Dolby 7.1",
  "iSense",
  "V-MAX",
  "Onyx",
] as const;

export type ProgrammePreferences = {
  pinnedIds: number[];
  language: "any" | "de" | "en" | "ov" | "omu";
  format?: (typeof FORMATS)[number];
};

const LANGUAGE_LABELS = {
  de: "Deutsch",
  en: "Englisch",
  ov: "OV",
  omu: "OmU",
};

/** A named dubbed or original version always states what is spoken. */
const SPOKEN_VERSION = {
  de: /^(?:df\b|(?:deutsche?|dt\.?|german)[\s-]*(?:ov\b|(?:original|sprach)?(?:fassung|version)\b))/i,
  en: /^(?:englische?|engl\.?|english)[\s-]*(?:ov\b|(?:original|sprach)?(?:fassung|version)\b)/i,
};
const LANGUAGE_NAME = {
  de: /^(?:(?:ov|sprache|audio)[\s:-]+)?(?:deutsch|german|de)$/i,
  en: /^(?:(?:ov|sprache|audio)[\s:-]+)?(?:englisch|english|engl\.?|en)$/i,
};
const SUBTITLES = /untertitel|subtitle|\b(?:ut|om[a-z]{0,2}u)\b/i;

const isSpoken = (language: "de" | "en", tags: string[]) => {
  const parts = tags.flatMap((tag) =>
    tag.split(/[,/|;()]/).map((part) => part.trim()),
  );
  if (parts.some((part) => SPOKEN_VERSION[language].test(part))) return true;
  // Cinemas also name the subtitle language on its own: "OmU, Englisch" is
  // used for a German film with English subtitles.
  return (
    !tags.some((tag) => SUBTITLES.test(tag)) &&
    parts.some((part) => LANGUAGE_NAME[language].test(part))
  );
};

/** The preferred version's label if the showing's own tags confirm it. */
export const matchedLanguage = (
  showing: ListingShowing,
  preferences?: ProgrammePreferences,
): string | undefined => {
  const language = preferences?.language ?? "any";
  if (language === "any") return undefined;

  const tags = [
    ...(showing.tags ?? []),
    ...(showing.showingAdditionalData ?? []),
  ];
  const label = LANGUAGE_LABELS[language];
  const matches =
    language === "de" || language === "en"
      ? isSpoken(language, tags)
      : isShowingMatchingFilters(showing.dateTime, tags, {
          selectedTags: [label],
          timeWindow: "all",
        });
  return matches ? label : undefined;
};

export const matchesFormat = (
  showing: Pick<ListingShowing, "dateTime" | "tags" | "showingAdditionalData">,
  preferences?: ProgrammePreferences,
) => {
  const format = preferences?.format;
  return (
    !!format &&
    format !== "any" &&
    isShowingMatchingFilters(
      showing.dateTime,
      [...(showing.tags ?? []), ...(showing.showingAdditionalData ?? [])],
      { selectedTags: [format], timeWindow: "all" },
    )
  );
};

// A pin comes first. Both preferences need to match the same screening to earn both points.
export const cinemaPreferenceScore = (
  { cinema, showings }: ListingCinemaEntry,
  preferences?: ProgrammePreferences,
) => {
  const pin = preferences?.pinnedIds.includes(cinema.id) ? 3 : 0;
  if (
    !preferences ||
    (preferences.language === "any" &&
      (!preferences.format || preferences.format === "any"))
  )
    return pin;
  let best = 0;
  for (const showing of showings) {
    const score =
      Number(!!matchedLanguage(showing, preferences)) +
      Number(matchesFormat(showing, preferences));
    best = Math.max(best, score);
    if (best === 2) break;
  }
  return pin + best;
};

/** Moves films with preferred screenings up, by their best cinema. Nothing is
 * removed, and equally ranked films keep the order they came in.
 */
export const rankProgramme = (
  movies: ListingMovieCard[],
  preferences: ProgrammePreferences,
): ListingMovieCard[] =>
  movies
    .map((movie) => ({
      movie,
      score: Math.max(
        0,
        ...(movie.cinemaEntries ?? movie.cinemas).map((entry) =>
          cinemaPreferenceScore(entry, preferences),
        ),
      ),
    }))
    .sort((left, right) => right.score - left.score)
    .map(({ movie }) => movie);
