import type { TmdbMovieDetailsResponse } from "@waslaeuftin/types/TmdbMovieDetailsResponse";
import type { MovieIdentityEvidence } from "@waslaeuftin/validators";
import {
  classifySneakTitle,
  extractYear,
  getMovieTitleCandidates,
  getScreenedPerformance,
  normalizeForComparison,
  normalizeMovieTitle,
  normalizeTitleOrdinals,
} from "@waslaeuftin/core";
import { env } from "@waslaeuftin/env";
import {
  hasTmdbTitleConflict,
  scoreTmdbCandidate,
} from "@waslaeuftin/helpers/similarity/scoreTmdbCandidate";
import {
  buildTmdbSearchQueries,
  filmPageQuery,
  providerTitleVariant,
} from "@waslaeuftin/helpers/tmdb/buildTmdbSearchQueries";
import { filmReferences } from "@waslaeuftin/helpers/tmdb/filmReferences";
import {
  compareFilmCredits,
  distributorTitles,
  festivalProgrammes,
  publishedCredits,
  publishedDirectingTeams,
} from "@waslaeuftin/helpers/tmdb/screeningEvidence";
import { tmdbQueue } from "@waslaeuftin/helpers/tmdb/tmdbQueue";
import { TmdbMatchEvaluation } from "@waslaeuftin/types/TmdbMatchEvaluation";
import { TmdbMovieSearchResponse } from "@waslaeuftin/types/TmdbMovieSearchResponse";
import { TmdbMovieSearchResult } from "@waslaeuftin/types/TmdbMovieSearchResult";
import { TmdbScoredMatch } from "@waslaeuftin/types/TmdbScoredMatch";
import { MovieIdentityEvidenceSchema } from "@waslaeuftin/validators";

export const MOVIE_MATCHER_VERSION = 31;

const DIRECTOR_SEPARATOR = /\s*[/;&,]\s*|\s+(?:und|and)\s+/i;

// "J. P. Jeunet" is Jean-Pierre Jeunet. The surname must be complete, and
// every other part must be the same name or its initial.
const isNameWithInitials = (name: string, fullName: string) => {
  const parts = normalizeForComparison(name).split(" ");
  const full = normalizeForComparison(fullName).split(" ");
  return (
    parts.length > 1 &&
    parts.length === full.length &&
    parts.every(
      (part, index) =>
        part === full[index] ||
        (part.length === 1 &&
          index < parts.length - 1 &&
          full[index]!.startsWith(part)),
    )
  );
};

const hasOfficialTrailer = (
  videos: TmdbMovieDetailsResponse["videos"],
  ids: MovieIdentityEvidence["youtubeTrailerIds"],
) =>
  videos?.results.some(
    (video) =>
      video.site === "YouTube" &&
      video.official &&
      (video.type === "Trailer" || video.type === "Teaser") &&
      ids?.includes(video.key),
  ) ?? false;

// ─── TMDB matcher ───────────────────────────────────────────────────────────
export class TmdbMovieMatcher {
  private readonly evaluationCache = new Map<string, TmdbMatchEvaluation>();
  private readonly alternativeTitleCache = new Map<number, string[]>();
  private readonly personAliasCache = new Map<number, string[]>();
  private readonly detailsCache = new Map<string, TmdbMovieDetailsResponse>();

  async evaluate(
    title: string,
    suppliedEvidence: MovieIdentityEvidence = {},
  ): Promise<TmdbMatchEvaluation> {
    const result = await this.evaluateListing(title, suppliedEvidence, true);
    if (
      result.decisionReason !== "insufficient-evidence" &&
      result.decisionReason !== "identity-evidence-conflict"
    )
      return result;

    // Retry only presentation labels. Keep the actual subtitle, tour stop and
    // concert year, and never replace an exact or ambiguous first result.
    let variant = title
      .replace(/^CineScream:\s+/i, "")
      .replace(/\s+\(digital,\s*deutsch\)$/i, "");
    let originalTitle = suppliedEvidence.originalTitle;
    const premiumFormat = /\s+[-–]\s+Infinity Vision$/i.test(title);
    if (premiumFormat) {
      if (
        !suppliedEvidence.director ||
        !suppliedEvidence.youtubeTrailerIds?.length
      )
        return result;
      variant = title.replace(/\s+[-–]\s+Infinity Vision$/i, "");
      originalTitle = originalTitle?.replace(
        /\s+(?:[-–]\s+)?Infinity Vision$/i,
        "",
      );
    } else if (
      /\s+Best of Cinema$/i.test(title) &&
      / 4K Restoration$/i.test(originalTitle ?? "")
    ) {
      variant = title.replace(/\s+Best of Cinema$/i, "");
      originalTitle = originalTitle?.replace(/ 4K Restoration$/i, "");
    } else if (/\bworld tour .+ in .+: live viewing$/i.test(title)) {
      variant = title.replace(/: live viewing$/i, "");
      originalTitle = originalTitle?.replace(/: live viewing$/i, "");
    } else if (
      /\bSilvesterkonzert\b/i.test(title) &&
      /\b20\d\d\b/.test(title)
    ) {
      variant = title
        .replace(/ Live im Kino\b/i, "")
        .replace(
          /\b(20\d\d)\s*\/\s*(\d{4}|\d{2})\b/,
          (season: string, year: string, next: string) =>
            String(Number(year) + 1).endsWith(next) ? year : season,
        );
    }
    if (!variant || variant === title) return result;
    const retry = await this.evaluateListing(
      variant,
      { ...suppliedEvidence, originalTitle },
      false,
    );
    const match = retry.acceptedCandidate;
    if (
      !match ||
      ![match.title, match.originalTitle].some(
        (name) => normalizeForComparison(name) === retry.normalizedTitle,
      )
    )
      return result;
    if (premiumFormat) {
      const regional = await this.getIdentityDetails(
        match.tmdbMovieId,
        "de-DE",
      );
      if (
        regional.id !== match.tmdbMovieId ||
        !hasOfficialTrailer(regional.videos, suppliedEvidence.youtubeTrailerIds)
      )
        return result;
    }
    return {
      ...retry,
      requestedTitle: title,
      normalizedTitle: result.normalizedTitle,
      retrievedIds: [
        ...new Set([
          ...(result.retrievedIds ?? []),
          ...(retry.retrievedIds ?? []),
        ]),
      ],
    };
  }

  private async evaluateListing(
    title: string,
    suppliedEvidence: MovieIdentityEvidence,
    allowVariant: boolean,
  ): Promise<TmdbMatchEvaluation> {
    const evidence = MovieIdentityEvidenceSchema.parse(suppliedEvidence);
    const market = evidence.releaseMarket ?? "DE";
    const searchLanguage =
      market === "DK"
        ? "da-DK"
        : market === "IT"
          ? "it-IT"
          : market === "DE"
            ? "de-DE"
            : `en-${market}`;
    // KinoHeld can supply the production year only in its original-title
    // field. Parse the explicit reissue format, not a standalone release year.
    const reissue = evidence.originalTitle?.match(
      /^(.+?)\s+\(((?:19|20)\d{2})\)\s+\(RE\)$/i,
    );
    const reissueYear = reissue ? Number(reissue[2]) : null;
    if (reissue) evidence.originalTitle = reissue[1];
    const {
      queries,
      normalizedTitle,
      normalizedMovieTitleForSearch,
      titleYear: listingYear,
      performance,
      isProgramme,
      presentationBase,
      bilingual,
      parts,
      first,
      second,
      festival,
      retrospective,
      requireFullTitle,
      programmeAliases,
      directorPrefix,
      castPrefix,
      marketingBase,
      extended,
    } = buildTmdbSearchQueries(title, evidence.originalTitle);
    const titleYear = listingYear ?? reissueYear;
    const requestedYear = evidence.productionYear ?? titleYear;
    const conflictingYear = Boolean(
      (titleYear && titleYear !== requestedYear) ||
      (reissueYear && reissueYear !== requestedYear),
    );
    if (
      classifySneakTitle(title).isUnannounced ||
      isProgramme ||
      conflictingYear ||
      (performance && !performance.season && !requestedYear)
    ) {
      return {
        requestedTitle: title,
        normalizedTitle,
        threshold: env.TMDB_MIN_CONFIDENCE_SCORE,
        bestCandidate: null,
        acceptedCandidate: null,
        decisionReason: conflictingYear
          ? "conflicting-year"
          : isProgramme
            ? "programme"
            : classifySneakTitle(title).isUnannounced
              ? "unannounced-screening"
              : "missing-production-context",
        candidates: [],
      };
    }
    const cacheKey = JSON.stringify([
      title.trim(),
      evidence,
      reissueYear,
      allowVariant,
    ]);

    const cached = this.evaluationCache.get(cacheKey);
    if (cached) {
      return { ...cached, requestedTitle: title };
    }

    const sourceAliases = [
      ...(evidence.officialTitleAliases ?? []),
      ...programmeAliases,
    ];
    const programme = festivalProgrammes.find(
      (entry) =>
        festival &&
        title.trim().toUpperCase().endsWith(`(${entry.label})`) &&
        normalizeForComparison(entry.title) === normalizedTitle &&
        entry.year === evidence.productionYear &&
        Math.round(
          entry.shorts.reduce(
            (total, duration) => total + duration,
            entry.feature,
          ),
        ) === evidence.runtimeMinutes,
    );
    const directorClaims = [
      evidence.director,
      ...(evidence.directorAlternatives ?? []),
    ].filter((claim): claim is string => Boolean(claim));
    const canVerifyCast = Boolean(
      !performance &&
      !presentationBase &&
      !extended &&
      !evidence.edition &&
      !evidence.germanTheatricalReleaseDate &&
      evidence.productionYear &&
      evidence.runtimeMinutes &&
      evidence.director &&
      (evidence.cast?.length ?? 0) >= 3,
    );
    const checkOpening = Boolean(
      !titleYear &&
      !performance &&
      !presentationBase &&
      !extended &&
      !evidence.edition &&
      !evidence.tmdbId &&
      !evidence.germanTheatricalReleaseDate &&
      (evidence.originalTitle || /\b[2-9]\b/.test(normalizedTitle)) &&
      evidence.productionYear &&
      evidence.runtimeMinutes &&
      evidence.catalogReleaseDate &&
      Math.abs(
        Number(evidence.catalogReleaseDate.slice(0, 4)) -
          evidence.productionYear,
      ) <= 1,
    );
    const catalogOriginal =
      checkOpening && evidence.originalTitle
        ? normalizeForComparison(evidence.originalTitle)
        : undefined;
    const checkAdjacentYear =
      canVerifyCast &&
      !titleYear &&
      !evidence.tmdbId &&
      !evidence.originalTitle;
    const verifiedYears = new Set<number>();
    const listingReferences = filmReferences.filter(
      (film) => normalizeForComparison(film.listing) === normalizedTitle,
    );
    const reference = listingReferences.find((film) => {
      if (
        film.mixedListing ||
        !evidence.director ||
        !(evidence.runtimeMinutes || film.distributor) ||
        performance ||
        extended ||
        evidence.edition ||
        evidence.germanTheatricalReleaseDate ||
        film.year !== evidence.productionYear ||
        (titleYear && film.releaseYear)
      )
        return false;
      const names = evidence.director.split(/,\s*/).flatMap((name) => {
        const credit =
          film.credits && Object.hasOwn(film.credits, name)
            ? film.credits[name]
            : undefined;
        return credit ? (credit.director?.split(", ") ?? []) : [name];
      });
      const directors = new Set(names.map(normalizeForComparison));
      const expected = film.director.split(", ").map(normalizeForComparison);
      return (
        directors.size === expected.length &&
        expected.every((name) => directors.has(name))
      );
    });
    const verifiedReferences = new Set<number>();
    const listedDirectors = evidence.director?.split(/\s*[,;/]\s*/) ?? [];
    const publishedTeam = publishedDirectingTeams.find(
      (team) =>
        !performance &&
        !extended &&
        !evidence.edition &&
        !titleYear &&
        normalizeForComparison(marketingBase ?? normalizedTitle) ===
          normalizeForComparison(team.title) &&
        (!evidence.germanTheatricalReleaseDate ||
          evidence.germanTheatricalReleaseDate === team.releaseDate) &&
        evidence.runtimeMinutes &&
        Math.abs(team.minutes - evidence.runtimeMinutes) <= 1 &&
        new Set(listedDirectors).size >= 2 &&
        listedDirectors.every((name) => team.directors.includes(name)),
    );
    const matchesReference = (movie: TmdbMovieSearchResult) =>
      reference &&
      extractYear(movie.release_date ?? "") ===
        (reference.releaseYear ?? reference.year) &&
      normalizeForComparison(movie.original_title) ===
        normalizeForComparison(reference.original);
    const published = publishedCredits.find(
      (entry) =>
        !performance &&
        normalizedTitle === normalizeForComparison(entry.title) &&
        evidence.originalTitle &&
        normalizeForComparison(evidence.originalTitle) ===
          normalizeForComparison(entry.originalTitle) &&
        evidence.runtimeMinutes === entry.runtime &&
        (!requestedYear || requestedYear === entry.year) &&
        evidence.director?.replace(/\s*\(co-director\)$/i, "") ===
          entry.names.join(", "),
    );
    const canVerifyCatalogYear = Boolean(
      !titleYear &&
      !performance &&
      evidence.productionYear &&
      (evidence.germanTheatricalReleaseDate ||
        evidence.youtubeTrailerIds?.length) &&
      evidence.originalTitle &&
      directorClaims.length &&
      evidence.runtimeMinutes,
    );
    const matchesOfficialTrailer = (
      videos: TmdbMovieDetailsResponse["videos"],
    ) => hasOfficialTrailer(videos, evidence.youtubeTrailerIds);
    const officialAliases = new Map<number, string[]>();
    // Regional cuts can have different lengths. Require the exact provider
    // runtime on this ID; don't spread the normal tolerance across all cuts.
    const hasRecordedRuntime = (id: number) => {
      const details = this.detailsCache.get(`${id}:`);
      return Boolean(
        evidence.runtimeMinutes &&
        details?.id === id &&
        details.translations?.translations.some(
          ({ data }) => data.runtime === evidence.runtimeMinutes,
        ),
      );
    };
    // 24 fps cinema masters run faster at 25 fps. Compare minute-rounded
    // lengths, without adding the normal five-minute tolerance to the result.
    const matchesPlaybackSpeed = (details: TmdbMovieDetailsResponse) => {
      const minutes = evidence.runtimeMinutes;
      if (!minutes || !details.runtime) return false;
      return [
        details.runtime,
        ...(details.translations?.translations.map(
          ({ data }) => data.runtime,
        ) ?? []),
      ].some(
        (runtime) =>
          runtime &&
          Math.abs(runtime - details.runtime!) <= 5 &&
          Math.round((Math.max(minutes, runtime) * 24) / 25) ===
            Math.min(minutes, runtime),
      );
    };
    // “Der Film” can also distinguish an adaptation. Only treat it as
    // marketing when the full base title, director and runtime all agree.
    const loadSourceTitleAliases = async (movie: TmdbMovieSearchResult) => {
      if (performance) return;
      const matchesTitle = (value: string) =>
        [movie.title, movie.original_title].some(
          (title) =>
            normalizeForComparison(title) === normalizeForComparison(value),
        );
      if (
        (presentationBase && matchesTitle(presentationBase)) ||
        (/\s[2-9]$/.test(normalizedTitle) &&
          matchesTitle(normalizedTitle.replace(/ (\d)$/, " Part $1"))) ||
        bilingual?.every(matchesTitle) ||
        (parts.length === 2 && parts.every(matchesTitle)) ||
        (directorPrefix?.[2] &&
          matchesTitle(directorPrefix[2]) &&
          (await this.getIdentityDetails(movie.id)).credits?.crew.some(
            (person) =>
              person.job === "Director" &&
              normalizeForComparison(person.name).split(" ").at(-1) ===
                normalizeForComparison(directorPrefix[1]!),
          )) ||
        (castPrefix?.[1] &&
          castPrefix[2] &&
          matchesTitle(castPrefix[2]) &&
          (await this.getIdentityDetails(movie.id)).credits?.cast?.some(
            (actor) =>
              normalizeForComparison(actor.name) ===
              normalizeForComparison(castPrefix[1]!),
          ))
      ) {
        officialAliases.set(movie.id, [normalizedMovieTitleForSearch]);
        return;
      }
      const distributor = distributorTitles.find(
        (entry) =>
          normalizeForComparison(entry.title) === normalizedTitle &&
          evidence.originalTitle &&
          normalizeForComparison(evidence.originalTitle) ===
            normalizeForComparison(entry.originalTitle) &&
          evidence.runtimeMinutes === entry.runtimeMinutes &&
          evidence.director === entry.director &&
          evidence.productionYear === extractYear(movie.release_date ?? "") &&
          normalizeForComparison(movie.original_title) ===
            normalizeForComparison(entry.originalTitle),
      );
      const aliases = sourceAliases.filter(
        (alias) =>
          normalizeTitleOrdinals(
            normalizeMovieTitle(alias.title).normalizedTitle,
          ) === normalizeTitleOrdinals(normalizedMovieTitleForSearch) &&
          alias.productionYear === extractYear(movie.release_date ?? "") &&
          [movie.title, movie.original_title].some(
            (title) =>
              normalizeTitleOrdinals(
                normalizeMovieTitle(title).normalizedTitle,
              ) ===
              normalizeTitleOrdinals(
                normalizeMovieTitle(alias.originalTitle).normalizedTitle,
              ),
          ),
      );
      // Verify the specific release, not a sequel sharing one director.
      if (
        publishedTeam &&
        movie.original_title === publishedTeam.title &&
        movie.release_date === publishedTeam.releaseDate
      ) {
        const details = await this.getIdentityDetails(movie.id);
        if (
          details.id === movie.id &&
          !details.runtime &&
          details.credits?.crew.some(
            (person) =>
              person.job === "Director" &&
              listedDirectors.includes(person.name),
          )
        ) {
          verifiedReferences.add(movie.id);
        }
      }
      const checkMarketing =
        marketingBase &&
        directorClaims.length &&
        evidence.runtimeMinutes &&
        [movie.title, movie.original_title].some(
          (value) =>
            normalizeTitleOrdinals(value) ===
            normalizeTitleOrdinals(marketingBase),
        );
      const localized = movie.title
        .split(/\s+[-–—]\s+/)
        .map(normalizeForComparison);
      const checkLocalization =
        canVerifyCast &&
        !evidence.originalTitle &&
        evidence.productionYear === extractYear(movie.release_date ?? "") &&
        localized.length === 2 &&
        !/\d/.test(movie.title) &&
        ((localized[1] === normalizedTitle && normalizedTitle.includes(" ")) ||
          (parts.length === 2 &&
            localized[0] === second &&
            localized[1] === first));
      if (
        !aliases.length &&
        !checkMarketing &&
        !distributor &&
        !checkLocalization
      )
        return;
      const details = await this.getIdentityDetails(movie.id);
      if (
        distributor &&
        details.id === movie.id &&
        details.release_dates?.results.some((country) =>
          country.release_dates.some(
            (release) =>
              release.type === 1 &&
              extractYear(release.release_date ?? "") ===
                distributor.productionYear,
          ),
        )
      )
        aliases.push(distributor);
      const runtime =
        details.runtime ||
        (await this.getIdentityDetails(movie.id, "de-DE")).runtime;
      const verified: string[] = [];
      if (
        checkLocalization &&
        details.id === movie.id &&
        runtime &&
        Math.abs(runtime - evidence.runtimeMinutes!) <= 5 &&
        this.matchesDirectors(directorClaims, details.credits?.crew ?? []) &&
        compareFilmCredits(evidence, details).castMatches >= 3
      )
        verified.push(normalizedMovieTitleForSearch);
      if (
        checkMarketing &&
        runtime &&
        Math.abs(runtime - evidence.runtimeMinutes!) <= 5
      ) {
        const crew = details.credits?.crew ?? [];
        await this.loadDirectorAliases(directorClaims, crew);
        if (
          verifiedReferences.has(movie.id) ||
          this.matchesDirectors(directorClaims, crew)
        )
          verified.push(normalizedMovieTitleForSearch);
      }
      for (const alias of aliases) {
        await this.loadDirectorAliases(
          [alias.director],
          details.credits?.crew ?? [],
        );
        if (
          runtime &&
          Math.abs(runtime - alias.runtimeMinutes) <= 5 &&
          this.matchesDirectors([alias.director], details.credits?.crew ?? [])
        )
          verified.push(alias.title);
      }
      if (verified.length) officialAliases.set(movie.id, verified);
    };
    const scoreWithEvidence = (
      movie: TmdbMovieSearchResult,
      aliases: string[] = officialAliases.get(movie.id) ?? [],
    ) => {
      if (hasTmdbTitleConflict(normalizedMovieTitleForSearch, movie, aliases))
        return 0;
      const candidateTitles = [movie.title, movie.original_title, ...aliases];
      const fullListingTitle = candidateTitles.some(
        (alias) =>
          normalizeTitleOrdinals(normalizeMovieTitle(alias).normalizedTitle) ===
          normalizeTitleOrdinals(normalizedMovieTitleForSearch),
      );
      // Removing an event label must not turn a near match into an identity
      // (e.g. Piccadilly vs Piccadilly Jim), even with high popularity.
      if (requireFullTitle && !fullListingTitle) return 0;
      const details = this.detailsCache.get(`${movie.id}:`);
      // An exact provider/TMDB official trailer cross-reference can establish
      // a working title, but never replaces the other identity constraints.
      const corroboratedTrailer = Boolean(
        fullListingTitle &&
        evidence.productionYear &&
        evidence.productionYear === extractYear(movie.release_date ?? "") &&
        evidence.runtimeMinutes &&
        details?.runtime &&
        Math.abs(evidence.runtimeMinutes - details.runtime) <= 5 &&
        this.matchesDirectors(directorClaims, details.credits?.crew ?? []) &&
        (matchesOfficialTrailer(details.videos) ||
          matchesOfficialTrailer(
            this.detailsCache.get(`${movie.id}:de-DE`)?.videos,
          )),
      );
      const originalTitleConflict =
        evidence.originalTitle &&
        !corroboratedTrailer &&
        !candidateTitles.some(
          (alias) =>
            normalizeTitleOrdinals(
              normalizeMovieTitle(alias).normalizedTitle,
            ) === normalizeTitleOrdinals(evidence.originalTitle!) ||
            // A shortened original can corroborate an already complete
            // listing identity, but cannot select an installment by itself.
            (fullListingTitle &&
              getMovieTitleCandidates(alias)
                .slice(1)
                .some(
                  (variant) =>
                    normalizeTitleOrdinals(variant) ===
                    normalizeTitleOrdinals(evidence.originalTitle!),
                )),
        );
      // Production and first release can straddle a year. An explicit year
      // in the listing remains a hard identity constraint.
      const releaseYear = extractYear(movie.release_date ?? "");
      const firstRecordedReleaseYear = Math.min(
        ...(details?.release_dates?.results
          .flatMap((country) =>
            country.release_dates.map((release) =>
              extractYear(release.release_date ?? ""),
            ),
          )
          .filter((year): year is number => year !== null) ?? []),
      );
      const theatricalRuntime =
        details?.runtime || this.detailsCache.get(`${movie.id}:de-DE`)?.runtime;
      const corroboratedFirstRelease = Boolean(
        !titleYear &&
        fullListingTitle &&
        evidence.productionYear &&
        releaseYear === evidence.productionYear + 1 &&
        firstRecordedReleaseYear === evidence.productionYear &&
        evidence.runtimeMinutes &&
        (details?.runtime || verifiedReferences.has(movie.id)) &&
        theatricalRuntime &&
        Math.abs(theatricalRuntime - evidence.runtimeMinutes) <= 5,
      );
      const corroboratedNativeYear = Boolean(
        !titleYear &&
        evidence.tmdbId === movie.id &&
        requestedYear &&
        releaseYear &&
        Math.abs(releaseYear - requestedYear) === 1 &&
        evidence.director &&
        details?.credits?.crew.some((person) => person.job === "Director") &&
        evidence.runtimeMinutes &&
        details?.runtime &&
        Math.abs(details.runtime - evidence.runtimeMinutes) <= 5,
      );
      const localReleases =
        details?.release_dates?.results
          .filter((country) => country.iso_3166_1 === market)
          .flatMap((country) => country.release_dates) ?? [];
      const localOpenings = localReleases
        .filter((release) => release.type === 2 || release.type === 3)
        .map((release) => release.release_date?.slice(0, 10))
        .filter((date): date is string => Boolean(date))
        .sort();
      const firstOpeningYear = extractYear(localOpenings[0] ?? "");
      // A catalog date can be a revival. Require the first local theatrical
      // opening. Numbered titles without an original need a tight runtime
      // and an opening in the release year, one year before the reported year.
      const verifiedOpening = Boolean(
        checkOpening &&
        details?.id === movie.id &&
        localOpenings[0] === evidence.catalogReleaseDate &&
        normalizeForComparison(movie.title) === normalizedTitle &&
        releaseYear &&
        Math.abs(releaseYear - evidence.productionYear!) <= 1 &&
        (catalogOriginal === normalizeForComparison(movie.original_title) ||
          (firstOpeningYear === releaseYear &&
            theatricalRuntime &&
            Math.abs(theatricalRuntime - evidence.runtimeMinutes!) <= 2 &&
            (catalogOriginal
              ? normalizeTitleOrdinals(catalogOriginal) ===
                normalizeTitleOrdinals(movie.original_title)
              : releaseYear === evidence.productionYear! - 1)) ||
          (movie.original_language === "fr" &&
            releaseYear === evidence.productionYear &&
            catalogOriginal?.replace(" et ", " ") ===
              normalizeForComparison(movie.original_title))) &&
        theatricalRuntime &&
        Math.abs(theatricalRuntime - evidence.runtimeMinutes!) <=
          (compareFilmCredits(evidence, details).castMatches >= 3 ? 10 : 5),
      );
      if (originalTitleConflict && !verifiedOpening) return 0;
      const verifiedInstallment = Boolean(
        retryInstallment &&
        evidence.productionYear &&
        releaseYear === evidence.productionYear + 1 &&
        firstOpeningYear === releaseYear &&
        details?.id === movie.id &&
        theatricalRuntime &&
        evidence.runtimeMinutes &&
        Math.abs(theatricalRuntime - evidence.runtimeMinutes) <= 1 &&
        [movie.title, movie.original_title].every(
          (name) => normalizeForComparison(name) === normalizedTitle,
        ),
      );
      // A revival year can differ from the film's release date. Require an
      // independently recorded local date, full credits and exact duration.
      const credits =
        details && evidence.tmdbId === movie.id && evidence.catalogReleaseDate
          ? compareFilmCredits(evidence, details)
          : undefined;
      const catalogYear = extractYear(evidence.catalogReleaseDate ?? "");
      const verifiedRevival =
        credits?.localRelease &&
        credits.independentWriter &&
        credits.castMatches >= 2 &&
        details?.runtime === evidence.runtimeMinutes &&
        evidence.productionYear &&
        catalogYear &&
        catalogYear < evidence.productionYear;
      // A catalog may date the first German release instead of production.
      // Only a named cut can use a later theatrical opening. For home media
      // require no German opening and an exact runtime on the native record.
      const nativeReleaseYear = Boolean(
        evidence.tmdbId === movie.id &&
        details?.id === movie.id &&
        !titleYear &&
        !performance &&
        !evidence.germanTheatricalReleaseDate &&
        evidence.productionYear &&
        releaseYear &&
        ((releaseYear < evidence.productionYear &&
          (verifiedRevival ||
            firstOpeningYear === evidence.productionYear ||
            (presentationBase &&
              /director'?s cut/i.test(normalizedMovieTitleForSearch) &&
              localOpenings.some(
                (date) => extractYear(date) === evidence.productionYear,
              )) ||
            (!localOpenings.length &&
              details.runtime === evidence.runtimeMinutes &&
              localReleases
                .filter(({ type }) => type === 4 || type === 5)
                .map(({ release_date }) => release_date)
                .sort()[0]
                ?.startsWith(`${evidence.productionYear}-`)))) ||
          (releaseYear > evidence.productionYear &&
            firstRecordedReleaseYear === evidence.productionYear &&
            details.release_dates?.results.some((country) =>
              country.release_dates.some(
                (release) =>
                  release.type === 1 &&
                  extractYear(release.release_date ?? "") ===
                    firstRecordedReleaseYear,
              ),
            ))),
      );
      // Without a native ID, a first local opening also needs both literal
      // titles, matching credits and close runtime. Never override a supplied date.
      const corroboratedCatalogYear = Boolean(
        (nativeReleaseYear ||
          (canVerifyCatalogYear &&
            (evidence.germanTheatricalReleaseDate
              ? market === "DE" &&
                localOpenings.includes(evidence.germanTheatricalReleaseDate)
              : (!evidence.tmdbId &&
                  details?.id === movie.id &&
                  firstOpeningYear === evidence.productionYear &&
                  releaseYear &&
                  releaseYear < firstOpeningYear &&
                  normalizeForComparison(movie.title) === normalizedTitle &&
                  normalizeForComparison(movie.original_title) ===
                    normalizeForComparison(evidence.originalTitle!) &&
                  theatricalRuntime &&
                  Math.abs(theatricalRuntime - evidence.runtimeMinutes!) <=
                    1) ||
                matchesOfficialTrailer(details?.videos) ||
                matchesOfficialTrailer(
                  this.detailsCache.get(`${movie.id}:de-DE`)?.videos,
                )))) &&
        fullListingTitle &&
        evidence.originalTitle &&
        candidateTitles.some(
          (alias) =>
            normalizeTitleOrdinals(
              normalizeMovieTitle(alias).normalizedTitle,
            ) === normalizeTitleOrdinals(evidence.originalTitle!),
        ) &&
        this.matchesDirectors(directorClaims, details?.credits?.crew ?? []) &&
        theatricalRuntime &&
        evidence.runtimeMinutes &&
        (Math.abs(theatricalRuntime - evidence.runtimeMinutes) <= 5 ||
          (nativeReleaseYear &&
            (hasRecordedRuntime(movie.id) ||
              (details && matchesPlaybackSpeed(details))))),
      );
      const scoringYear =
        verifiedOpening ||
        verifiedInstallment ||
        verifiedYears.has(movie.id) ||
        corroboratedNativeYear ||
        corroboratedFirstRelease ||
        corroboratedCatalogYear
          ? null
          : requestedYear;
      return Math.max(
        scoreTmdbCandidate(
          normalizedMovieTitleForSearch,
          movie,
          scoringYear,
          aliases,
        ),
        evidence.originalTitle
          ? scoreTmdbCandidate(
              evidence.originalTitle,
              movie,
              scoringYear,
              aliases,
            )
          : 0,
      );
    };
    const loadCatalogYearEvidence = async (
      movie: TmdbMovieSearchResult,
      aliases: string[] = [],
    ) => {
      if (
        !canVerifyCatalogYear ||
        extractYear(movie.release_date ?? "") === requestedYear ||
        ![normalizedMovieTitleForSearch, evidence.originalTitle!].every(
          (title) =>
            [movie.title, movie.original_title, ...aliases].some(
              (alias) =>
                normalizeTitleOrdinals(
                  normalizeMovieTitle(alias).normalizedTitle,
                ) === normalizeTitleOrdinals(title),
            ),
        )
      )
        return;
      const details = await this.getIdentityDetails(movie.id);
      if (
        !details.runtime ||
        (!evidence.germanTheatricalReleaseDate &&
          !matchesOfficialTrailer(details.videos))
      )
        await this.getIdentityDetails(movie.id, "de-DE");
      await this.loadDirectorAliases(
        directorClaims,
        details.credits?.crew ?? [],
      );
    };
    const scoredCandidates: TmdbScoredMatch[] = [];
    const searchCandidates = new Map<number, TmdbMovieSearchResult>();

    const search = (query: string, language: string, broaden = false) =>
      tmdbQueue.run(async () => {
        const searchUrl = new URL("https://api.themoviedb.org/3/search/movie");
        searchUrl.searchParams.set("api_key", env.TMDB_API_KEY);
        searchUrl.searchParams.set("query", query);
        searchUrl.searchParams.set("language", language);
        if (market !== "DE") searchUrl.searchParams.set("region", market);
        searchUrl.searchParams.set("include_adult", "false");
        searchUrl.searchParams.set("page", "1");
        if (
          requestedYear &&
          !broaden &&
          !(canVerifyCatalogYear && evidence.germanTheatricalReleaseDate)
        ) {
          searchUrl.searchParams.set(
            evidence.productionYear && !titleYear
              ? "year"
              : "primary_release_year",
            String(requestedYear),
          );
        }

        const searchResponse = await fetch(searchUrl, {
          headers: { Accept: "application/json" },
        });

        if (!searchResponse.ok) {
          throw new Error(
            `TMDB search failed (${searchResponse.status}) for query "${query}"`,
          );
        }

        const result = (await searchResponse.json()) as TmdbMovieSearchResponse;
        return { query, result };
      });

    const results = await Promise.all(
      (evidence.tmdbId ? [] : queries).map((query) =>
        search(query, searchLanguage),
      ),
    );
    // The provider's production year can exclude the theatrical release.
    // Never feed unrelated results of the broader search into fuzzy scoring.
    let referenceRetry: TmdbMovieSearchResponse | undefined;
    if (
      reference &&
      !evidence.tmdbId &&
      !results.some(({ result }) => result.results.some(matchesReference))
    ) {
      const retry = await search(
        reference.search ?? reference.original,
        searchLanguage,
        true,
      );
      retry.result.results = retry.result.results.filter(matchesReference);
      referenceRetry = retry.result;
      results.push(retry);
    }
    const hasListingHit = () =>
      results.some(({ result }) =>
        result.results.some((movie) =>
          [movie.title, movie.original_title].some(
            (value) => normalizeForComparison(value) === normalizedTitle,
          ),
        ),
      );
    // Only retry a named installment when the year filter returned a
    // different member of the same series. Keep all hits for ambiguity checks.
    const retryInstallment = Boolean(
      !titleYear &&
      !performance &&
      !evidence.germanTheatricalReleaseDate &&
      evidence.productionYear &&
      evidence.runtimeMinutes &&
      !evidence.originalTitle &&
      !directorClaims.length &&
      parts.length === 2 &&
      first &&
      second &&
      /\p{L}/u.test(second) &&
      !hasListingHit() &&
      results.some(({ result }) =>
        result.results.some((movie) =>
          getMovieTitleCandidates(movie.original_title)
            .slice(1)
            .some((stem) => normalizeTitleOrdinals(stem) === first),
        ),
      ),
    );
    if (
      results.length &&
      (canVerifyCatalogYear || retryInstallment) &&
      !evidence.germanTheatricalReleaseDate &&
      !hasListingHit()
    ) {
      results.push(
        await search(normalizedMovieTitleForSearch, searchLanguage, true),
      );
    }
    if ((checkAdjacentYear || checkOpening) && !hasListingHit()) {
      // Don't let an unrestricted retry introduce unrelated fuzzy results.
      const retry = await search(
        normalizedMovieTitleForSearch,
        searchLanguage,
        true,
      );
      retry.result.results = retry.result.results.filter(
        (movie) =>
          Math.abs(
            (extractYear(movie.release_date ?? "") ?? 0) -
              evidence.productionYear!,
          ) === 1 &&
          [movie.title, movie.original_title].some(
            (name) => normalizeForComparison(name) === normalizedTitle,
          ),
      );
      results.push(retry);
    }
    const germanSpelling = normalizedMovieTitleForSearch.replace(
      /\bHallelujah$/i,
      "Halleluja",
    );
    // TMDB can return no hits even for an exact German title containing
    // commas. Retry discovery only; score against the unmodified listing.
    if (
      results.length &&
      results.every(({ result }) => !result.results.length)
    ) {
      const retry = germanSpelling.replace(/,\s+/g, " ");
      if (!queries.includes(retry))
        results.push(await search(retry, searchLanguage));
    }
    const retrievedIds = new Set(
      results.flatMap(({ result }) => result.results.map((movie) => movie.id)),
    );
    // German search falls back to the original script when a translation
    // is missing. Check English even with an exact hit: a second film may
    // share its English title. Join only by ID, never by result rank.
    const missingTranslation =
      /\p{Script=Latin}/u.test(normalizedTitle) &&
      results.some(
        ({ query, result }) =>
          query === normalizedMovieTitleForSearch &&
          result.results.some(
            (movie) =>
              movie.title === movie.original_title &&
              /\p{L}/u.test(movie.title) &&
              !/\p{Script=Latin}/u.test(movie.title),
          ),
      );
    const matchesBilingualListing = (
      movie: Pick<TmdbMovieSearchResult, "title" | "original_title">,
    ) =>
      parts.length === 2 &&
      normalizeTitleOrdinals(movie.title) === first &&
      normalizeTitleOrdinals(movie.original_title) === second;
    let unseenExactMatch = false;
    if (
      !evidence.tmdbId &&
      !performance &&
      (festival ||
        missingTranslation ||
        ((retrospective || retrievedIds.size > 0) && !hasListingHit()))
    ) {
      const english = await search(normalizedMovieTitleForSearch, "en-US");
      for (const movie of english.result.results) {
        if (normalizeForComparison(movie.title) === normalizedTitle) {
          // English-only results can expose a collision, but cannot supply
          // a translation for a different ID on the German page.
          if (!retrievedIds.has(movie.id)) unseenExactMatch = true;
          officialAliases.set(movie.id, [movie.title]);
        } else if (matchesBilingualListing(movie)) {
          officialAliases.set(movie.id, [normalizedMovieTitleForSearch]);
        }
        retrievedIds.add(movie.id);
      }
    }
    if (evidence.tmdbId) {
      // An explicit native ID selects a candidate, not an unconditional match.
      // It still goes through the same title, year, director and runtime checks.
      const details = await tmdbQueue.run(async () => {
        const url = new URL(
          `https://api.themoviedb.org/3/movie/${evidence.tmdbId}`,
        );
        url.searchParams.set("api_key", env.TMDB_API_KEY);
        url.searchParams.set("language", "de-DE");
        url.searchParams.set(
          "append_to_response",
          "credits,release_dates,videos",
        );
        const response = await fetch(url, {
          headers: { Accept: "application/json" },
        });
        if (response.status === 404) return undefined;
        if (!response.ok)
          throw new Error(
            `TMDB native identity failed (${response.status}) for ${evidence.tmdbId}`,
          );
        const value = (await response.json()) as TmdbMovieDetailsResponse;
        if (
          value.id !== evidence.tmdbId ||
          !value.title ||
          !value.original_title
        )
          throw new Error(
            "TMDB native identity response does not match requested movie",
          );
        return value;
      });
      // Yorck sends placeholders such as ID 1. An ID unknown to TMDB is no
      // evidence, and must not hold back the cinema's whole programme.
      if (!details)
        return this.evaluate(title, { ...evidence, tmdbId: undefined });
      this.detailsCache.set(`${details.id}:de-DE`, details);
      const english = await this.getIdentityDetails(details.id);
      const nativeCredits = compareFilmCredits(evidence, english);
      // A stale ID is disprovable only with positive, incompatible evidence.
      // A missing record, a spelling difference or a remake alone isn't enough.
      const nativeYear = extractYear(details.release_date ?? "");
      // The localized runtime can belong to the feature. Require matching
      // director credits on both responses for the short before retrying.
      const shortInsteadOfFeature = Boolean(
        english.runtime &&
        english.runtime > 0 &&
        english.runtime <= 30 &&
        english.credits?.crew.some(
          ({ job, id }) =>
            job === "Director" &&
            id &&
            details.credits?.crew.some(
              (person) => person.job === "Director" && person.id === id,
            ),
        ) &&
        !compareFilmCredits(evidence, details).castMatches &&
        evidence.runtimeMinutes &&
        evidence.runtimeMinutes >= 75 &&
        nativeYear !== evidence.productionYear &&
        english.original_title === evidence.originalTitle &&
        normalizeForComparison(english.original_title) === normalizedTitle,
      );
      if (
        canVerifyCast &&
        !reissue &&
        evidence.originalTitle &&
        nativeYear &&
        english.id === details.id &&
        english.title &&
        english.credits?.crew.some((p) => p.job === "Director") &&
        english.original_title === details.original_title &&
        !nativeCredits.castMatches &&
        (shortInsteadOfFeature ||
          (Math.abs(nativeYear - evidence.productionYear!) > 2 &&
            english.credits.cast?.length &&
            ![details.title, english.title, details.original_title].some(
              (name) =>
                [
                  normalizedTitle,
                  normalizeForComparison(evidence.originalTitle!),
                ].includes(normalizeForComparison(name)),
            )))
      ) {
        await this.loadDirectorAliases(directorClaims, english.credits.crew);
        if (!this.matchesDirectors(directorClaims, english.credits.crew)) {
          const retry = await this.evaluate(title, {
            ...evidence,
            tmdbId: undefined,
          });
          const match = retry.acceptedCandidate;
          if (
            match &&
            match.tmdbMovieId !== details.id &&
            normalizeForComparison(match.originalTitle) ===
              normalizeForComparison(evidence.originalTitle) &&
            extractYear(match.releaseDate ?? "") === evidence.productionYear
          ) {
            const replacement = await this.getIdentityDetails(
              match.tmdbMovieId,
            );
            const credits = compareFilmCredits(evidence, replacement);
            if (
              replacement.id === match.tmdbMovieId &&
              replacement.original_title === match.originalTitle &&
              extractYear(replacement.release_date ?? "") ===
                evidence.productionYear &&
              replacement.runtime &&
              Math.abs(replacement.runtime - evidence.runtimeMinutes!) <=
                (shortInsteadOfFeature ? 5 : 1) &&
              this.matchesDirectors(
                [evidence.director!],
                replacement.credits?.crew ?? [],
              ) &&
              (shortInsteadOfFeature
                ? credits.localRelease && credits.castMatches >= 3
                : credits.castMatches >= 2)
            ) {
              const recovered = {
                ...retry,
                retrievedIds: [details.id, ...(retry.retrievedIds ?? [])],
              };
              this.evaluationCache.set(cacheKey, recovered);
              return recovered;
            }
          }
        }
      }
      // A catalogue may hyphenate a compound or stop at the first sentence
      // of a title. Bind both spellings to the same dated German release.
      if (
        !performance &&
        english.id === details.id &&
        evidence.originalTitle === normalizedMovieTitleForSearch &&
        evidence.productionYear === extractYear(details.release_date ?? "") &&
        evidence.runtimeMinutes &&
        english.runtime &&
        Math.abs(english.runtime - evidence.runtimeMinutes) <= 1 &&
        nativeCredits.localRelease &&
        (normalizeForComparison(
          normalizedMovieTitleForSearch.replace(/(?<=\p{L})-(?=\p{L})/gu, ""),
        ) === normalizeForComparison(details.original_title) ||
          (canVerifyCast &&
            /[!?]$/.test(normalizedMovieTitleForSearch) &&
            details.original_title.startsWith(
              `${normalizedMovieTitleForSearch} `,
            ) &&
            !/\d/.test(
              details.original_title.slice(
                normalizedMovieTitleForSearch.length,
              ),
            ) &&
            this.matchesDirectors(
              directorClaims,
              english.credits?.crew ?? [],
            ) &&
            nativeCredits.independentWriter &&
            nativeCredits.castMatches >= 3))
      )
        officialAliases.set(details.id, [normalizedMovieTitleForSearch]);
      const recording = published?.recording;
      if (
        published &&
        recording &&
        english.id === details.id &&
        english.release_date === recording.date &&
        details.release_date === recording.date &&
        english.original_title === details.original_title &&
        english.title.startsWith(`${published.originalTitle} - `) &&
        english.runtime &&
        Math.abs(english.runtime - published.runtime) <= 1 &&
        english.credits?.cast?.some(
          (person) => person.name === recording.company,
        ) &&
        english.credits.crew.some(
          (person) =>
            person.job === "Choreographer" &&
            person.name === recording.choreographer,
        ) &&
        this.matchesDirectors([published.director], english.credits.crew)
      ) {
        officialAliases.set(details.id, [
          published.title,
          published.originalTitle,
        ]);
        directorClaims.push(published.director);
      }
      // A native ID skips search, but the English detail response can verify
      // a festival title or both halves of a bilingual listing for that ID.
      if (
        !performance &&
        english.id === details.id &&
        english.title &&
        english.original_title === details.original_title &&
        (normalizeForComparison(english.title) === normalizedTitle ||
          (evidence.originalTitle &&
            normalizeForComparison(english.title) ===
              normalizeForComparison(evidence.originalTitle)) ||
          matchesBilingualListing(english))
      ) {
        officialAliases.set(details.id, [
          matchesBilingualListing(english)
            ? normalizedMovieTitleForSearch
            : english.title,
        ]);
      }
      if (
        requestedYear &&
        requestedYear !== extractYear(details.release_date ?? "")
      )
        await this.loadDirectorAliases(
          directorClaims,
          english.credits?.crew ?? [],
        );
      // A distributor can append a translation to the original title. Bind
      // it only to the supplied ID, exact release and independently named cast.
      if (
        canVerifyCast &&
        evidence.originalTitle?.startsWith(`${title} – `) &&
        !/\d|\b(?:[ivx]+|part|teil|chapter|cut|edition)\b/iu.test(
          evidence.originalTitle.slice(title.length),
        ) &&
        english.id === details.id &&
        english.original_title === title &&
        details.original_title === title &&
        nativeYear === evidence.productionYear &&
        nativeCredits.localRelease &&
        nativeCredits.castMatches >= 3 &&
        this.matchesDirectors([evidence.director!], english.credits?.crew ?? [])
      )
        officialAliases.set(details.id, [title, evidence.originalTitle]);
      results.push({
        query: `tmdb:${details.id}`,
        result: {
          results: [
            { ...details, genre_ids: details.genres.map((genre) => genre.id) },
          ],
        },
      });
    }

    for (const { query, result } of results) {
      // A same-title remake anywhere on the page can make the match ambiguous.
      // Limit expensive alias retrieval below, never identity discovery.
      for (const movieResult of result.results) {
        if (performance) {
          const candidatePerformance = getScreenedPerformance(
            `${movieResult.title} ${movieResult.original_title}`,
          );
          if (
            !candidatePerformance ||
            candidatePerformance.brand !== performance.brand ||
            (performance.season &&
              performance.season !== candidatePerformance.season)
          )
            continue;
        }
        await loadSourceTitleAliases(movieResult);
        if (reference && matchesReference(movieResult)) {
          const details = await this.getIdentityDetails(movieResult.id);
          const versions = reference.versions;
          const { castMatches } = compareFilmCredits(evidence, details);
          // A published writing credit is not permission to drop a name
          // unless the same film independently credits that writer.
          const writers = Object.entries(reference.credits ?? {}).filter(
            ([, credit]) => credit.role === "Writer",
          );
          if (
            details.id === movieResult.id &&
            details.original_title === movieResult.original_title &&
            writers.every(
              ([writer]) =>
                castMatches >= 4 &&
                details.runtime === evidence.runtimeMinutes &&
                details.credits?.crew.some(
                  ({ job, name }) =>
                    (job === "Writer" || job === "Screenplay") &&
                    normalizeForComparison(name) ===
                      normalizeForComparison(writer),
                ),
            ) &&
            details.runtime &&
            (versions
              ? evidence.runtimeMinutes === versions.theatrical &&
                details.runtime === versions.extended
              : evidence.runtimeMinutes
                ? Math.abs(details.runtime - evidence.runtimeMinutes) <= 5
                : details.runtime === reference.distributor?.minutes) &&
            this.matchesDirectors(
              [reference.director],
              details.credits?.crew ?? [],
            ) &&
            (castMatches >= 2 ||
              // Transliteration can differ. Require the distributor's complete
              // listed cast in the provider feed and a direct TMDB overlap.
              (castMatches >= 1 &&
                reference.distributor?.minutes === details.runtime &&
                reference.distributor.cast.every((name) =>
                  evidence.cast?.includes(name),
                )) ||
              (!evidence.cast?.length &&
                reference.documentaryMinutes !== undefined &&
                reference.documentaryMinutes === evidence.runtimeMinutes))
          ) {
            verifiedReferences.add(movieResult.id);
            if (reference.releaseYear) verifiedYears.add(movieResult.id);
            officialAliases.set(movieResult.id, [
              normalizedMovieTitleForSearch,
            ]);
          }
        }
        if (
          result === referenceRetry &&
          !verifiedReferences.has(movieResult.id)
        )
          continue;
        await loadCatalogYearEvidence(
          movieResult,
          officialAliases.get(movieResult.id),
        );
        if (
          evidence.youtubeTrailerIds?.length &&
          evidence.originalTitle &&
          evidence.productionYear ===
            extractYear(movieResult.release_date ?? "") &&
          [movieResult.title, movieResult.original_title].some(
            (alias) =>
              normalizeTitleOrdinals(
                normalizeMovieTitle(alias).normalizedTitle,
              ) === normalizeTitleOrdinals(normalizedMovieTitleForSearch),
          )
        ) {
          const details = await this.getIdentityDetails(movieResult.id);
          await this.loadDirectorAliases(
            directorClaims,
            details.credits?.crew ?? [],
          );
          if (
            directorClaims.length &&
            !matchesOfficialTrailer(details.videos) &&
            normalizeForComparison(evidence.originalTitle) !==
              normalizeForComparison(movieResult.original_title)
          )
            await this.getIdentityDetails(movieResult.id, "de-DE");
        }
        const yearOffset =
          (extractYear(movieResult.release_date ?? "") ?? 0) -
          (evidence.productionYear ?? 0);
        if (
          !titleYear &&
          !evidence.tmdbId &&
          evidence.productionYear &&
          evidence.runtimeMinutes &&
          (yearOffset === 1 ||
            ((checkAdjacentYear || checkOpening) && yearOffset === -1) ||
            (checkOpening &&
              yearOffset === 0 &&
              catalogOriginal !==
                normalizeForComparison(movieResult.original_title))) &&
          [movieResult.title, movieResult.original_title].some(
            (alias) =>
              normalizeTitleOrdinals(
                normalizeMovieTitle(alias).normalizedTitle,
              ) === normalizeTitleOrdinals(normalizedMovieTitleForSearch),
          )
        ) {
          // A festival premiere can predate the primary theatrical release.
          // Fetch authoritative dates rather than assuming a year tolerance.
          const details = await this.getIdentityDetails(movieResult.id);
          if ((retryInstallment || checkOpening) && !details.runtime)
            await this.getIdentityDetails(movieResult.id, "de-DE");
          if (checkAdjacentYear)
            await this.loadDirectorAliases(
              directorClaims,
              details.credits?.crew ?? [],
            );
          if (
            checkAdjacentYear &&
            details.id === movieResult.id &&
            details.runtime &&
            Math.abs(details.runtime - evidence.runtimeMinutes) <= 5 &&
            this.matchesDirectors(
              directorClaims,
              details.credits?.crew ?? [],
            ) &&
            compareFilmCredits(evidence, details).castMatches >= 3
          )
            verifiedYears.add(movieResult.id);
        }
        searchCandidates.set(movieResult.id, movieResult);
        scoredCandidates.push({
          tmdbMovieId: movieResult.id,
          title: movieResult.title,
          originalTitle: movieResult.original_title,
          posterPath: movieResult.poster_path,
          releaseDate: movieResult.release_date,
          popularity: movieResult.popularity,
          confidence: scoreWithEvidence(movieResult),
          sourceQuery: query,
        });
      }
    }

    const byTmdbId = new Map<number, TmdbScoredMatch>();
    for (const candidate of scoredCandidates) {
      const existing = byTmdbId.get(candidate.tmdbMovieId);
      if (!existing || candidate.confidence > existing.confidence) {
        byTmdbId.set(candidate.tmdbMovieId, candidate);
      }
    }

    const hasFullAlias = (candidate: TmdbScoredMatch) =>
      [
        candidate.title,
        candidate.originalTitle,
        ...(officialAliases.get(candidate.tmdbMovieId) ?? []),
      ].some(
        (alias) =>
          normalizeTitleOrdinals(normalizeMovieTitle(alias).normalizedTitle) ===
            normalizeTitleOrdinals(normalizedMovieTitleForSearch) ||
          (Boolean(evidence.originalTitle) &&
            normalizeTitleOrdinals(
              normalizeMovieTitle(alias).normalizedTitle,
            ) === normalizeTitleOrdinals(evidence.originalTitle!)),
      );
    const isAmbiguousPair = (best: TmdbScoredMatch, other: TmdbScoredMatch) => {
      if (other.confidence < env.TMDB_MIN_CONFIDENCE_SCORE) return false;
      const bestIsFull = hasFullAlias(best);
      const otherIsFull = hasFullAlias(other);
      // The short title of a different film can also be an exact match.
      // Don't let an omitted subtitle or a contracted spelling decide that tie.
      if (
        bestIsFull &&
        !otherIsFull &&
        !requestedYear &&
        !evidence.originalTitle
      ) {
        if (
          !normalizedTitle.includes(" ") &&
          getMovieTitleCandidates(other.originalTitle)
            .slice(1)
            .some((stem) => normalizeForComparison(stem) === normalizedTitle)
        )
          return true;
        if (
          [other.title, other.originalTitle].some(
            (value) =>
              /in['’](?:\s|$)/i.test(value) &&
              normalizeForComparison(
                value.replace(/in['’](?=\s|$)/gi, "ing"),
              ) === normalizedTitle,
          )
        )
          return true;
      }
      return (
        (bestIsFull && otherIsFull) ||
        (!bestIsFull &&
          !otherIsFull &&
          [best, other].every((match) =>
            getMovieTitleCandidates(match.title)
              .slice(1)
              .some(
                (variant) =>
                  normalizeTitleOrdinals(variant) ===
                  normalizeTitleOrdinals(normalizedMovieTitleForSearch),
              ),
          )) ||
        (!bestIsFull &&
          normalizeForComparison(
            normalizeMovieTitle(best.title).normalizedTitle,
          ) ===
            normalizeForComparison(
              normalizeMovieTitle(other.title).normalizedTitle,
            )) ||
        (best.confidence - other.confidence < 0.02 &&
          !(bestIsFull && !otherIsFull))
      );
    };
    const initialBest = [...byTmdbId.values()].sort(
      (a, b) => b.confidence - a.confidence,
    )[0];
    const titleOnly =
      !requestedYear &&
      !evidence.originalTitle &&
      !evidence.tmdbId &&
      !directorClaims.length &&
      !evidence.runtimeMinutes;
    // A longer localized title may have an official short form. Check the
    // alias before preferring an exact hit; a prefix alone is not a tie.
    const shortTitleCandidates = new Set<number>();
    if (titleOnly && initialBest && hasFullAlias(initialBest)) {
      for (const candidate of byTmdbId.values()) {
        if (candidate.tmdbMovieId === initialBest.tmdbMovieId) continue;
        // A localization may append its standalone title to the original.
        // Only look up this suffix when the entire prefix is accounted for.
        const [base, subtitle, extra] =
          candidate.title.split(/\s+[-–—]\s+|:\s*/);
        if (
          (base &&
            subtitle &&
            !extra &&
            normalizeForComparison(base) ===
              normalizeForComparison(candidate.originalTitle) &&
            normalizeForComparison(subtitle) === normalizedTitle) ||
          (candidate.confidence >= env.TMDB_MIN_CONFIDENCE_SCORE &&
            getMovieTitleCandidates(candidate.title)
              .slice(1)
              .some((stem) => normalizeForComparison(stem) === normalizedTitle))
        )
          shortTitleCandidates.add(candidate.tmdbMovieId);
      }
    }
    // A festival premiere can precede the primary release even when no
    // trailer has been supplied. Only look up this spelling on the native ID.
    const georgianAlias =
      canVerifyCast &&
      evidence.tmdbId &&
      evidence.originalTitle &&
      /^kh\p{L}+\s/iu.test(evidence.originalTitle) &&
      searchCandidates.get(evidence.tmdbId)?.original_language === "ka"
        ? normalizeForComparison(evidence.originalTitle).replace(/^kh/, "x")
        : undefined;
    // Resolve official aliases for unresolved titles, ambiguity and local-date
    // corroboration. Keep retrieval bounded to seven identities; discovery
    // across years does not waive the final year and identity checks.
    const needsAliasSearch =
      (canVerifyCatalogYear &&
        evidence.germanTheatricalReleaseDate &&
        [...searchCandidates.values()].some(
          (movie) => extractYear(movie.release_date ?? "") !== requestedYear,
        )) ||
      ((evidence.originalTitle ||
        getMovieTitleCandidates(normalizedMovieTitleForSearch).length > 1 ||
        /\b\d+\b/.test(
          normalizeTitleOrdinals(normalizedMovieTitleForSearch),
        )) &&
        ![...byTmdbId.values()].some(
          (candidate) => candidate.confidence >= env.TMDB_MIN_CONFIDENCE_SCORE,
        )) ||
      (initialBest &&
        [...byTmdbId.values()].some(
          (candidate) =>
            candidate.tmdbMovieId !== initialBest.tmdbMovieId &&
            isAmbiguousPair(initialBest, candidate),
        ));
    if (!performance && (needsAliasSearch || shortTitleCandidates.size)) {
      // Spend the bounded alias lookups on exact title stems first, even
      // when an unrelated query filled the first page.
      const matchesStem = (movie: TmdbMovieSearchResult) =>
        parts.length === 2 &&
        [movie.title, movie.original_title].some(
          (value) =>
            normalizeForComparison(value) === normalizeForComparison(parts[0]!),
        );
      for (const candidate of [...searchCandidates.values()]
        .filter((movie) =>
          needsAliasSearch
            ? !requestedYear ||
              canVerifyCatalogYear ||
              (georgianAlias && movie.id === evidence.tmdbId) ||
              extractYear(movie.release_date ?? "") === requestedYear
            : shortTitleCandidates.has(movie.id),
        )
        .sort((a, b) => Number(matchesStem(b)) - Number(matchesStem(a)))
        .slice(0, 7)) {
        let aliases = this.alternativeTitleCache.get(candidate.id);
        if (!aliases) {
          aliases = await tmdbQueue.run(async () => {
            const url = new URL(
              `https://api.themoviedb.org/3/movie/${candidate.id}/alternative_titles`,
            );
            url.searchParams.set("api_key", env.TMDB_API_KEY);
            const response = await fetch(url, {
              headers: { Accept: "application/json" },
            });
            if (response.status === 404) return undefined;
            if (!response.ok)
              throw new Error(
                `TMDB alternate titles failed (${response.status}) for ${candidate.id}`,
              );
            const data = (await response.json()) as {
              titles: { title: string }[];
            };
            return data.titles.map((alias) => alias.title);
          });
          // Search can still list a deleted movie. A missing alias endpoint
          // alone is not enough evidence to remove a competing identity.
          if (!aliases) {
            const url = new URL(
              `https://api.themoviedb.org/3/movie/${candidate.id}`,
            );
            url.searchParams.set("api_key", env.TMDB_API_KEY);
            const status = await tmdbQueue.run(async () => {
              const response = await fetch(url);
              await response.body?.cancel();
              return response.status;
            });
            if (status !== 404 || candidate.id === evidence.tmdbId)
              throw new Error(
                `TMDB alternate titles failed (404) for ${candidate.id}; movie status ${status}`,
              );
            byTmdbId.delete(candidate.id);
            continue;
          }
          this.alternativeTitleCache.set(candidate.id, aliases);
        }
        const evidenceAliases = [
          ...(officialAliases.get(candidate.id) ?? []),
          ...aliases,
        ];
        // A numbered working title can combine a recorded short alias with
        // the exact subtitle. Never infer an installment from the cast alone.
        if (
          canVerifyCast &&
          evidence.originalTitle &&
          parts.length === 2 &&
          first &&
          second &&
          evidence.productionYear ===
            extractYear(candidate.release_date ?? "") &&
          normalizeTitleOrdinals(candidate.original_title) ===
            normalizeTitleOrdinals(normalizedMovieTitleForSearch) &&
          aliases.some((alias) => {
            const stem = normalizeTitleOrdinals(alias);
            return (
              / \d+$/.test(stem) &&
              stem.replace(/ \d+$/, "") === first &&
              `${stem} ${second}` ===
                normalizeTitleOrdinals(evidence.originalTitle!)
            );
          })
        ) {
          const details = await this.getIdentityDetails(candidate.id);
          if (
            details.id === candidate.id &&
            details.runtime === evidence.runtimeMinutes &&
            compareFilmCredits(evidence, details).castMatches >= 3 &&
            this.matchesDirectors(directorClaims, details.credits?.crew ?? [])
          )
            evidenceAliases.push(evidence.originalTitle);
        }
        // Georgian ხ is transcribed as kh or x. Only reconcile the initial
        // sound against a recorded alias of this dated festival screening.
        if (
          georgianAlias &&
          evidence.tmdbId === candidate.id &&
          evidence.originalTitle &&
          normalizeForComparison(candidate.title) === normalizedTitle &&
          aliases.some(
            (alias) => normalizeForComparison(alias) === georgianAlias,
          )
        ) {
          const details = await this.getIdentityDetails(candidate.id);
          if (
            details.id === candidate.id &&
            details.original_title === candidate.original_title &&
            details.runtime &&
            Math.abs(details.runtime - evidence.runtimeMinutes!) <= 1 &&
            details.release_dates?.results.some((country) =>
              country.release_dates.some(
                (release) =>
                  release.type === 1 &&
                  extractYear(release.release_date ?? "") ===
                    evidence.productionYear,
              ),
            ) &&
            this.matchesDirectors(
              [evidence.director!],
              details.credits?.crew ?? [],
            ) &&
            compareFilmCredits(evidence, details).castMatches >= 4
          )
            evidenceAliases.push(evidence.originalTitle);
        }
        // Keep the entire subtitle. Both the German title with its article
        // and the full composite without it must belong to this ID.
        if (
          checkAdjacentYear &&
          parts.length === 2 &&
          second &&
          /^(?:der|die|das) /.test(second) &&
          normalizeTitleOrdinals(candidate.title) === second &&
          aliases.some(
            (alias) =>
              normalizeTitleOrdinals(alias) ===
              `${first} ${second.replace(/^(?:der|die|das) /, "")}`,
          )
        ) {
          const details = await this.getIdentityDetails(candidate.id);
          if (
            details.id === candidate.id &&
            details.runtime === evidence.runtimeMinutes &&
            extractYear(candidate.release_date ?? "") ===
              evidence.productionYear &&
            compareFilmCredits(evidence, details).castMatches >= 5 &&
            details.credits?.crew.some(
              (p) =>
                p.job === "Director" &&
                normalizeForComparison(p.name.replaceAll("-", "")) ===
                  normalizeForComparison(evidence.director!),
            )
          )
            evidenceAliases.push(normalizedMovieTitleForSearch);
        }
        // Both halves of a bilingual title must be recorded names of this film.
        // Matching identity metadata cannot establish an unknown translation
        // or justify discarding a named installment.
        if (
          parts.length === 2 &&
          [candidate.title, candidate.original_title].some(
            (title) =>
              normalizeTitleOrdinals(
                normalizeMovieTitle(title).normalizedTitle,
              ) === first,
          ) &&
          first !== second
        ) {
          const officialTranslation = [
            candidate.title,
            candidate.original_title,
            ...aliases,
          ].some((alias) =>
            getMovieTitleCandidates(alias).some(
              (variant) => normalizeTitleOrdinals(variant) === second,
            ),
          );
          // Some localizations reverse title and subject. Require an exact
          // recorded reversal, not a fuzzy spelling correction.
          const reversed = aliases.some((alias) => {
            const pair = alias.split(/:\s*/).map(normalizeTitleOrdinals);
            return pair.length === 2 && pair[0] === second && pair[1] === first;
          });
          if (officialTranslation || reversed)
            evidenceAliases.push(normalizedMovieTitleForSearch);
        }
        await loadCatalogYearEvidence(candidate, evidenceAliases);
        officialAliases.set(candidate.id, evidenceAliases);
        const scored = byTmdbId.get(candidate.id)!;
        scored.confidence = Math.max(
          scored.confidence,
          scoreWithEvidence(candidate, evidenceAliases),
        );
      }
    }

    const candidates = [...byTmdbId.values()];
    const rejectedCandidates: NonNullable<
      TmdbMatchEvaluation["rejectedCandidates"]
    > = [];
    for (const candidate of byTmdbId.values()) {
      if (
        hasTmdbTitleConflict(
          normalizedMovieTitleForSearch,
          searchCandidates.get(candidate.tmdbMovieId)!,
          officialAliases.get(candidate.tmdbMovieId),
        )
      ) {
        rejectedCandidates.push({
          tmdbMovieId: candidate.tmdbMovieId,
          titleConflict: true,
          directorConflict: false,
          runtimeConflict: false,
          observedDirectors: [],
          observedRuntime: null,
        });
        byTmdbId.delete(candidate.tmdbMovieId);
      }
    }
    if (directorClaims.length || evidence.runtimeMinutes) {
      // Check after alias retrieval, so aliases cannot bypass constraints.
      for (const candidate of [...byTmdbId.values()].filter(
        (candidate) => candidate.confidence >= env.TMDB_MIN_CONFIDENCE_SCORE,
      )) {
        const details = await this.getIdentityDetails(candidate.tmdbMovieId);
        const directors =
          details.credits?.crew
            .filter((person) => person.job === "Director")
            .map((person) => person.name) ?? [];
        await this.loadDirectorAliases(
          directorClaims,
          details.credits?.crew ?? [],
        );
        let directorConflict = Boolean(
          directorClaims.length &&
          directors.length &&
          !verifiedReferences.has(candidate.tmdbMovieId) &&
          !this.matchesDirectors(directorClaims, details.credits?.crew ?? []) &&
          !(
            published &&
            !published.recording &&
            details.id === candidate.tmdbMovieId &&
            published.year === extractYear(candidate.releaseDate ?? "") &&
            normalizeForComparison(candidate.originalTitle) ===
              normalizeForComparison(published.originalTitle) &&
            directors.includes(published.director) &&
            hasRecordedRuntime(candidate.tmdbMovieId) &&
            matchesOfficialTrailer(details.videos)
          ),
        );
        const identityTitles = [
          candidate.title,
          candidate.originalTitle,
          ...(officialAliases.get(candidate.tmdbMovieId) ?? []),
        ].map((alias) =>
          normalizeTitleOrdinals(normalizeMovieTitle(alias).normalizedTitle),
        );
        const fullRuntimeTitle = identityTitles.includes(
          normalizeTitleOrdinals(normalizedMovieTitleForSearch),
        );
        if (
          directorConflict &&
          fullRuntimeTitle &&
          details.id === candidate.tmdbMovieId &&
          !performance &&
          !extended &&
          !evidence.edition
        ) {
          // Italian cinemas shorten first names ("P. Farrelly"). Clear only the
          // conflict; a shortened name never counts as evidence for a film.
          if (
            directorClaims.some((claim) =>
              claim
                .split(DIRECTOR_SEPARATOR)
                .every((name) =>
                  directors.some((director) =>
                    isNameWithInitials(name, director),
                  ),
                ),
            )
          )
            directorConflict = false;
          // A co-director may accompany but never replace a director.
          if (
            details.credits?.crew.some(
              (person) =>
                person.job === "Co-Director" &&
                listedDirectors.includes(person.name),
            ) &&
            compareFilmCredits(evidence, details).directingTeam
          )
            directorConflict = false;
        }
        // A cinema can list a second director missing from TMDB. Require the
        // recorded full alias, credited director, same year and official teaser.
        if (
          directorConflict &&
          !performance &&
          !evidence.edition &&
          !extended &&
          !details.runtime &&
          directors.length === 1 &&
          directorClaims.length === 1 &&
          evidence.youtubeTrailerIds?.length &&
          evidence.productionYear &&
          evidence.productionYear ===
            extractYear(candidate.releaseDate ?? "") &&
          officialAliases
            .get(candidate.tmdbMovieId)
            ?.some((alias) => normalizeForComparison(alias) === normalizedTitle)
        ) {
          const names = directorClaims[0]!
            .split(/\s*,\s*/)
            .map(normalizeForComparison);
          if (
            names.length === 2 &&
            names.every(Boolean) &&
            names.includes(normalizeForComparison(directors[0]!))
          ) {
            const regional = await this.getIdentityDetails(
              candidate.tmdbMovieId,
              "de-DE",
            );
            if (
              regional.id === candidate.tmdbMovieId &&
              matchesOfficialTrailer(regional.videos)
            )
              directorConflict = false;
          }
        }
        if (
          directorConflict &&
          canVerifyCast &&
          fullRuntimeTitle &&
          details.id === candidate.tmdbMovieId &&
          evidence.productionYear ===
            extractYear(candidate.releaseDate ?? "") &&
          details.runtime &&
          Math.abs(details.runtime - evidence.runtimeMinutes!) <= 5
        ) {
          const credits = compareFilmCredits(evidence, details);
          const nativeOriginal =
            evidence.tmdbId === details.id &&
            evidence.originalTitle === candidate.originalTitle;
          if (
            (credits.castMatches >= 3 ||
              (nativeOriginal && credits.castMatches >= 1)) &&
            (credits.directingTeam ||
              directors.some(
                (name) =>
                  normalizeForComparison(name.replaceAll("-", "")) ===
                  normalizeForComparison(evidence.director!),
              ))
          )
            directorConflict = false;
        }
        // When the only shared title is the provider's original, an unknown
        // runtime cannot establish a different localized listing (Papaya).
        if (
          !details.runtime &&
          evidence.runtimeMinutes &&
          !requestedYear &&
          !directorClaims.length &&
          !evidence.tmdbId &&
          evidence.originalTitle &&
          [candidate.title, candidate.originalTitle].every(
            (name) =>
              normalizeForComparison(name) ===
              normalizeForComparison(evidence.originalTitle!),
          ) &&
          !fullRuntimeTitle
        ) {
          byTmdbId.delete(candidate.tmdbMovieId);
          continue;
        }
        // Disney lists Doomsday at 150 min, as does Cinfinity. TMDB has
        // listed it at 165 min. Accept that specific discrepancy only when
        // the complete listing title and credited directors corroborate it.
        const corroboratedDoomsdayRuntime =
          candidate.tmdbMovieId === 1003596 &&
          normalizedTitle === normalizeForComparison("Avengers: Doomsday") &&
          evidence.runtimeMinutes === 150 &&
          details.runtime === 165 &&
          directors.length > 0 &&
          directorClaims.length > 0 &&
          !directorConflict;
        let runtimeConflict = Boolean(
          evidence.runtimeMinutes &&
          details.runtime &&
          Math.abs(details.runtime - evidence.runtimeMinutes) > 5 &&
          !corroboratedDoomsdayRuntime &&
          !(
            reference?.versions && verifiedReferences.has(candidate.tmdbMovieId)
          ) &&
          // An explicitly advertised extended cut can be longer than TMDB's
          // theatrical cut, but it must corroborate the full film identity.
          !(
            (evidence.edition === "extended" || extended) &&
            evidence.runtimeMinutes > details.runtime &&
            evidence.originalTitle &&
            hasFullAlias(candidate)
          ),
        );
        // A verified regional runtime can also support a listed subtitle
        // when the native ID and complete original title identify the film.
        if (
          runtimeConflict &&
          !performance &&
          !directorConflict &&
          directorClaims.length &&
          directors.length &&
          evidence.originalTitle &&
          normalizeForComparison(evidence.originalTitle) ===
            normalizeForComparison(candidate.originalTitle) &&
          hasRecordedRuntime(candidate.tmdbMovieId) &&
          (fullRuntimeTitle ||
            normalizeForComparison(candidate.title) ===
              normalizeForComparison(germanSpelling) ||
            (evidence.tmdbId === candidate.tmdbMovieId &&
              evidence.productionYear ===
                extractYear(candidate.releaseDate ?? "") &&
              candidate.title
                .split(/\s+[-–—]\s+|:\s*/)
                .slice(1)
                .some(
                  (part) => normalizeForComparison(part) === normalizedTitle,
                )))
        )
          runtimeConflict = false;
        if (runtimeConflict && !directorConflict && fullRuntimeTitle) {
          const verifiedCredits =
            directorClaims.length > 0 && directors.length > 0;
          // Corroborate one conflicting field, never two. A shared cast
          // cannot bridge a different year, a missing subtitle or a new cut.
          if (
            !performance &&
            !extended &&
            !evidence.edition &&
            !presentationBase &&
            verifiedCredits &&
            details.id === candidate.tmdbMovieId &&
            evidence.productionYear &&
            evidence.productionYear ===
              extractYear(candidate.releaseDate ?? "") &&
            details.runtime &&
            evidence.runtimeMinutes &&
            Math.abs(details.runtime - evidence.runtimeMinutes) <=
              details.runtime * 0.15
          ) {
            const credits = compareFilmCredits(evidence, details);
            const nativeIdentity =
              evidence.tmdbId === candidate.tmdbMovieId &&
              evidence.originalTitle &&
              normalizeForComparison(evidence.originalTitle) ===
                normalizeForComparison(candidate.originalTitle);
            if (
              (nativeIdentity &&
                (credits.castMatches >= 3 ||
                  (credits.independentWriter && credits.localRelease))) ||
              (canVerifyCast &&
                !evidence.tmdbId &&
                !evidence.originalTitle &&
                credits.castMatches >= 3 &&
                [candidate.title, candidate.originalTitle].some(
                  (title) => normalizeForComparison(title) === normalizedTitle,
                ))
            )
              continue;
          }
          if (
            !performance &&
            details.id === candidate.tmdbMovieId &&
            evidence.originalTitle &&
            identityTitles.includes(
              normalizeTitleOrdinals(evidence.originalTitle),
            ) &&
            ((programme &&
              verifiedCredits &&
              programme.feature === details.runtime &&
              programme.year === extractYear(candidate.releaseDate ?? "")) ||
              ((reissueYear ||
                (verifiedCredits &&
                  evidence.tmdbId === details.id &&
                  evidence.productionYear)) &&
                matchesPlaybackSpeed(details)))
          )
            continue;
          // TMDB can report a different regional runtime for the same film.
          // Keep the same tolerance; neither language replaces the other.
          const regionalDetails = await this.getIdentityDetails(
            candidate.tmdbMovieId,
            "de-DE",
          );
          // A shared official trailer identifies the film despite a runtime
          // disagreement. It cannot replace either full title,
          // known director agreement, year constraints or ambiguity checks.
          const corroboratedTrailer = Boolean(
            !performance &&
            ((evidence.originalTitle &&
              identityTitles.includes(
                normalizeTitleOrdinals(evidence.originalTitle),
              ) &&
              verifiedCredits) ||
              (!extended &&
                !evidence.edition &&
                !presentationBase &&
                details.id === candidate.tmdbMovieId &&
                details.runtime &&
                evidence.runtimeMinutes &&
                Math.abs(details.runtime - evidence.runtimeMinutes) <= 10 &&
                (!evidence.originalTitle ||
                  normalizeForComparison(evidence.originalTitle) ===
                    normalizeForComparison(candidate.originalTitle)) &&
                compareFilmCredits(evidence, details).castMatches >=
                  (verifiedCredits ? 2 : 3))) &&
            (matchesOfficialTrailer(details.videos) ||
              matchesOfficialTrailer(regionalDetails.videos)),
          );
          if (
            corroboratedTrailer ||
            (regionalDetails.runtime &&
              Math.abs(regionalDetails.runtime - evidence.runtimeMinutes!) <= 5)
          )
            runtimeConflict = false;
        }
        if (directorConflict || runtimeConflict) {
          rejectedCandidates.push({
            tmdbMovieId: candidate.tmdbMovieId,
            directorConflict,
            runtimeConflict,
            observedDirectors: directors,
            observedRuntime: details.runtime ?? null,
          });
          byTmdbId.delete(candidate.tmdbMovieId);
        }
      }
    }

    // A confirmed full alias beats a popular film matching only a prefix.
    const fullOfficialMatches = [...byTmdbId.values()].filter((candidate) =>
      officialAliases
        .get(candidate.tmdbMovieId)
        ?.some(
          (alias) =>
            normalizeTitleOrdinals(
              normalizeMovieTitle(alias).normalizedTitle,
            ) === normalizeTitleOrdinals(normalizedMovieTitleForSearch),
        ),
    );
    let bestCandidate: TmdbScoredMatch | null = null;
    for (const candidate of fullOfficialMatches.length
      ? fullOfficialMatches
      : byTmdbId.values()) {
      if (!bestCandidate || candidate.confidence > bestCandidate.confidence) {
        bestCandidate = candidate;
      }
    }

    const alternatives = [...byTmdbId.values()].filter(
      (candidate) =>
        candidate.tmdbMovieId !== bestCandidate?.tmdbMovieId &&
        candidate.confidence >= env.TMDB_MIN_CONFIDENCE_SCORE,
    );
    const ambiguous =
      bestCandidate &&
      ((unseenExactMatch && !requestedYear && !evidence.originalTitle) ||
        // A published translation can identify another film even when TMDB
        // omits it from search. This can veto a guess, never select a film.
        (titleOnly &&
          listingReferences.some(
            (film) =>
              (film.releaseYear ?? film.year) !==
                extractYear(bestCandidate.releaseDate ?? "") &&
              normalizeForComparison(film.original) !==
                normalizeForComparison(bestCandidate.originalTitle),
          )) ||
        alternatives.some((candidate) =>
          isAmbiguousPair(bestCandidate, candidate),
        ));

    const acceptedCandidate =
      bestCandidate &&
      !ambiguous &&
      // A lone word shared only with a localized prefix is not an identity.
      (normalizedTitle.includes(" ") ||
        requestedYear ||
        evidence.originalTitle ||
        evidence.tmdbId ||
        hasFullAlias(bestCandidate) ||
        !getMovieTitleCandidates(bestCandidate.title)
          .slice(1)
          .some((stem) => normalizeForComparison(stem) === normalizedTitle)) &&
      bestCandidate.confidence >= env.TMDB_MIN_CONFIDENCE_SCORE
        ? bestCandidate
        : null;

    const evaluation: TmdbMatchEvaluation = {
      requestedTitle: title,
      normalizedTitle,
      threshold: env.TMDB_MIN_CONFIDENCE_SCORE,
      bestCandidate,
      acceptedCandidate,
      decisionReason: acceptedCandidate
        ? "matched"
        : ambiguous
          ? "ambiguous"
          : rejectedCandidates.length &&
              ![...byTmdbId.values()].some(
                (candidate) =>
                  candidate.confidence >= env.TMDB_MIN_CONFIDENCE_SCORE,
              )
            ? "identity-evidence-conflict"
            : "insufficient-evidence",
      retrievedIds: [...retrievedIds],
      candidates,
      rejectedCandidates,
    };
    // Only retry failed listings. A retry cannot itself generate variants.
    if (
      allowVariant &&
      !acceptedCandidate &&
      !ambiguous &&
      !evidence.tmdbId &&
      !evidence.originalTitle &&
      !titleYear &&
      !performance &&
      !presentationBase &&
      !extended &&
      !evidence.edition &&
      !evidence.germanTheatricalReleaseDate &&
      !listingReferences.some((film) => film.mixedListing) &&
      evidence.director &&
      evidence.productionYear &&
      (evidence.cast?.length ?? 0) >= 3
    ) {
      const names = evidence.director
        .split(/,\s*/)
        .map((name) => name.replace(/\s+\([IVX]+\)$/, ""));
      const directors = [...new Set(names)].filter(
        (name) =>
          !names.some(
            (other) => other !== name && other.replaceAll("ø", "oe") === name,
          ),
      );
      const director = directors.join(", ");
      const variant = evidence.runtimeMinutes
        ? providerTitleVariant(
            title,
            candidates.map((candidate) => candidate.title),
          )
        : title;
      const retries: {
        query: string;
        kind: "variant" | "page" | "bilingual";
      }[] = [];
      if (variant !== title || director !== evidence.director)
        retries.push({ query: variant, kind: "variant" });
      if (
        evidence.runtimeMinutes &&
        evidence.cast!.length >= 5 &&
        !requireFullTitle &&
        !/\d/.test(normalizeTitleOrdinals(title))
      ) {
        const page =
          evidence.filmPageUrl &&
          filmPageQuery(evidence.filmPageUrl, evidence.productionYear);
        if (page && normalizeForComparison(page) !== normalizedTitle)
          retries.push({ query: page, kind: "page" });
        if (
          parts.length === 2 &&
          first &&
          second?.includes(" ") &&
          first !== second
        )
          retries.push({ query: parts[1]!, kind: "bilingual" });
      }
      for (const { query, kind } of retries) {
        const retry = await this.evaluateListing(
          query,
          { ...evidence, director },
          false,
        );
        const match = retry.acceptedCandidate;
        if (match) {
          const details = await this.getIdentityDetails(match.tmdbMovieId);
          if (
            kind === "bilingual" &&
            (normalizeTitleOrdinals(details.title) !== first ||
              normalizeTitleOrdinals(details.original_title) !== second ||
              details.runtime !== evidence.runtimeMinutes)
          )
            continue;
          if (kind === "page") {
            const localized = normalizeTitleOrdinals(match.title);
            const listing = normalizeTitleOrdinals(title);
            const hint = normalizeTitleOrdinals(
              query.replace(/ and /gi, " & "),
            );
            // An omitted installment needs the same number in the URL and
            // original title, plus the entire localized subtitle.
            const original = normalizeTitleOrdinals(details.original_title);
            const installment =
              parts.length === 2 &&
              / \d+$/.test(original) &&
              hint.startsWith(`${original} `) &&
              localized === `${original} ${second}` &&
              original.replace(/ \d+$/, "") === first;
            const fullName = [
              details.title,
              details.original_title,
              match.title,
            ].some(
              (name) =>
                normalizeTitleOrdinals(name.replace(/ and /gi, " & ")) === hint,
            );
            if (
              !details.runtime ||
              Math.abs(details.runtime - evidence.runtimeMinutes!) > 1 ||
              extractYear(details.release_date ?? "") !==
                evidence.productionYear ||
              details.credits?.crew.filter(
                (person) => person.job === "Director",
              ).length !== directors.length ||
              (!installment &&
                (!fullName ||
                  /\d/.test(hint) ||
                  (parts.length > 1 &&
                    localized !== listing &&
                    !localized.startsWith(`${listing} `))))
            )
              continue;
          }
          if (
            details.id === match.tmdbMovieId &&
            details.original_title === match.originalTitle &&
            this.matchesDirectors([director], details.credits?.crew ?? []) &&
            compareFilmCredits(evidence, details).castMatches >=
              (kind === "variant" ? 3 : 5)
          ) {
            const recovered = {
              ...retry,
              requestedTitle: title,
              normalizedTitle,
              retrievedIds: [
                ...new Set([...retrievedIds, ...(retry.retrievedIds ?? [])]),
              ],
            };
            this.evaluationCache.set(cacheKey, recovered);
            return recovered;
          }
        }
      }
    }
    this.evaluationCache.set(cacheKey, evaluation);

    return evaluation;
  }

  private matchesDirectors(
    claims: string[],
    crew: NonNullable<TmdbMovieDetailsResponse["credits"]>["crew"],
  ) {
    const names = new Set(
      crew
        .filter((person) => person.job === "Director")
        .flatMap((person) => [
          person.name,
          ...(person.original_name ? [person.original_name] : []),
          ...(this.personAliasCache.get(person.id) ?? []),
        ])
        .map(normalizeForComparison),
    );
    return claims.some((claim) => {
      if (names.has(normalizeForComparison(claim))) return true;
      const requested = claim.split(DIRECTOR_SEPARATOR);
      return requested.every(
        (name) =>
          Boolean(name.trim()) && names.has(normalizeForComparison(name)),
      );
    });
  }

  private async loadDirectorAliases(
    claims: string[],
    crew: NonNullable<TmdbMovieDetailsResponse["credits"]>["crew"],
  ) {
    if (!claims.length || this.matchesDirectors(claims, crew)) return;
    for (const person of crew.filter((person) => person.job === "Director")) {
      if (
        !Number.isSafeInteger(person.id) ||
        person.id <= 0 ||
        this.personAliasCache.has(person.id)
      )
        continue;
      const aliases = await tmdbQueue.run(async () => {
        const url = new URL(`https://api.themoviedb.org/3/person/${person.id}`);
        url.searchParams.set("api_key", env.TMDB_API_KEY);
        const response = await fetch(url, {
          headers: { Accept: "application/json" },
        });
        if (!response.ok)
          throw new Error(
            `TMDB person aliases failed (${response.status}) for ${person.id}`,
          );
        const data = (await response.json()) as {
          id: number;
          also_known_as?: string[];
        };
        if (data.id !== person.id)
          throw new Error(
            "TMDB person aliases response does not match requested person",
          );
        return data.also_known_as ?? [];
      });
      this.personAliasCache.set(person.id, aliases);
      if (this.matchesDirectors(claims, crew)) return;
    }
  }

  private async getIdentityDetails(tmdbMovieId: number, language = "") {
    const cacheKey = `${tmdbMovieId}:${language}`;
    const cached = this.detailsCache.get(cacheKey);
    if (cached) return cached;
    const details = await tmdbQueue.run(async () => {
      const url = new URL(`https://api.themoviedb.org/3/movie/${tmdbMovieId}`);
      url.searchParams.set("api_key", env.TMDB_API_KEY);
      if (language) url.searchParams.set("language", language);
      url.searchParams.set(
        "append_to_response",
        language
          ? "credits,release_dates,videos"
          : "credits,release_dates,videos,translations",
      );
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (!response.ok)
        throw new Error(
          `TMDB identity details failed (${response.status}) for ${tmdbMovieId}`,
        );
      return (await response.json()) as TmdbMovieDetailsResponse;
    });
    this.detailsCache.set(cacheKey, details);
    return details;
  }
}
