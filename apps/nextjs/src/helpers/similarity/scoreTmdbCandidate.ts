import {
  extractYear,
  getMovieTitleCandidates,
  normalizeMovieTitle,
  normalizeTitleOrdinals,
} from "@waslaeuftin/core";
import { getDiceSimilarity } from "@waslaeuftin/helpers/similarity/getDiceSimilarity";
import { getTokenOverlapScore } from "@waslaeuftin/helpers/similarity/getTokenOverlapScore";
import { TmdbMovieSearchResult } from "@waslaeuftin/types/TmdbMovieSearchResult";

// Only a named subtitle can identify an installment without its ordinal.
// Never drop a number inside the title or before generic marketing copy.
const withoutFranchiseOrdinal = (title: string) => {
  const [base, ...subtitle] =
    normalizeMovieTitle(title).normalizedTitle.split(/\s+[-–—]\s+|:\s*/);
  const name = normalizeTitleOrdinals(subtitle.join(" "));
  if (
    !base ||
    !name ||
    /^(?:der film|the movie|eine wahre geschichte|director s cut|directors cut)$/.test(
      name,
    )
  )
    return null;
  const stem = normalizeTitleOrdinals(base);
  if (!/ (?:[1-9]|10)$/.test(stem)) return null;
  return `${stem.slice(0, stem.lastIndexOf(" "))} ${name}`;
};

export const hasTmdbTitleConflict = (
  requestedTitle: string,
  result: TmdbMovieSearchResult,
  alternativeTitles: string[] = [],
) => {
  const requestedTitles = getMovieTitleCandidates(requestedTitle).map(
    normalizeTitleOrdinals,
  );
  const requested = requestedTitles[0] ?? "";
  const candidateTitles = [
    result.title,
    result.original_title,
    ...alternativeTitles,
  ].map((title) =>
    normalizeTitleOrdinals(normalizeMovieTitle(title).normalizedTitle),
  );
  const requestedNumbers = requested.match(/\b\d+\b/g) ?? [];
  const unnumbered = requestedNumbers.length
    ? withoutFranchiseOrdinal(requestedTitle)
    : null;
  if (
    requestedNumbers.length &&
    !candidateTitles.some(
      (candidate) =>
        (candidate.match(/\b\d+\b/g) ?? []).join(" ") ===
          requestedNumbers.join(" ") || candidate === unnumbered,
    )
  )
    return true;

  // A full official alias can corroborate a subtitle. Matching only one half
  // cannot establish the other title in a bilingual listing or installment.
  const requestedParts = normalizeMovieTitle(requestedTitle)
    .normalizedTitle.split(/\s+[-–—]\s+|:\s*/)
    .map(normalizeTitleOrdinals);
  return (
    requestedTitles.length > 1 &&
    [result.title, result.original_title, ...alternativeTitles].some((title) =>
      getMovieTitleCandidates(title)
        .map(normalizeTitleOrdinals)
        .some((variant) => requestedParts.includes(variant)),
    ) &&
    !candidateTitles.includes(requested) &&
    !(unnumbered && candidateTitles.includes(unnumbered))
  );
};

export const scoreTmdbCandidate = (
  requestedNormalizedTitle: string,
  result: TmdbMovieSearchResult,
  requestedYear: number | null = null,
  alternativeTitles: string[] = [],
) => {
  const releaseYear = extractYear(result.release_date ?? "");
  if (requestedYear && requestedYear !== releaseYear) {
    return 0;
  }
  if (hasTmdbTitleConflict(requestedNormalizedTitle, result, alternativeTitles))
    return 0;

  // A cinema may omit a subtitle, but not a sequel number. Compare each
  // localized/original title independently so unrelated variants cannot
  // contribute different parts of the same score.
  // Shortened requests are search queries, not identity evidence.
  const requestedTitle = normalizeTitleOrdinals(
    getMovieTitleCandidates(requestedNormalizedTitle)[0] ?? "",
  );
  const requestedNumbers = requestedTitle.match(/\b\d+\b/g) ?? [];
  const candidateTitles = [
    result.title,
    result.original_title,
    ...alternativeTitles,
  ];
  const originalBase = normalizeTitleOrdinals(
    getMovieTitleCandidates(result.original_title).at(-1) ?? "",
  );
  const localizedBase = getMovieTitleCandidates(result.title).at(-1) ?? "";
  // An official numbered alias can establish the ordinal for the localized
  // franchise prefix too. Never infer sequel order from popularity or years.
  for (const alias of alternativeTitles) {
    for (const variant of getMovieTitleCandidates(alias)) {
      const numberedBase =
        normalizeTitleOrdinals(variant).match(/^(.*)\s+(\d+)$/);
      if (numberedBase?.[1] === originalBase)
        candidateTitles.push(`${localizedBase} ${numberedBase[2]}`);
    }
  }
  let titleScore = 0;

  for (const [aliasIndex, title] of candidateTitles.entries()) {
    for (const [candidateIndex, variant] of getMovieTitleCandidates(
      title,
    ).entries()) {
      const candidate = normalizeTitleOrdinals(variant);
      const candidateNumbers = candidate.match(/\b\d+\b/g) ?? [];
      let requested = requestedTitle;
      const hasOrdinalConflict =
        requestedNumbers.join(" ") !== candidateNumbers.join(" ");
      if (hasOrdinalConflict) {
        // Some official localized titles omit a franchise ordinal. Only
        // tolerate it when the entire remaining title matches, including
        // the named subtitle and any split-part number (Mockingjay Teil 1).
        if (
          candidateIndex !== 0 ||
          withoutFranchiseOrdinal(requestedNormalizedTitle) !== candidate
        )
          continue;
        requested = candidate;
      }
      if (!candidate || !requested) continue;

      const inclusionBoost =
        candidate.includes(requested) || requested.includes(candidate)
          ? 0.04
          : 0;
      const exactMatchBoost = candidate === requested ? 0.02 : 0;

      titleScore = Math.max(
        titleScore,
        0.58 * getDiceSimilarity(requested, candidate) +
          0.28 * getTokenOverlapScore(requested, candidate) +
          inclusionBoost +
          exactMatchBoost -
          (candidateIndex > 0 ? 0.02 : 0) -
          (aliasIndex === 1 ? 0.04 : 0),
      );
    }
  }

  const releaseYearBoost =
    requestedYear && releaseYear && requestedYear === releaseYear ? 0.02 : 0;

  // Leave headroom: clamping every exact title to 1 erased the popularity
  // signal that distinguishes films sharing a title.
  const popularityBoost = Math.min(result.popularity / 150, 1) * 0.06;

  const score = titleScore + releaseYearBoost + popularityBoost;

  return Math.max(0, Math.min(1, score));
};
