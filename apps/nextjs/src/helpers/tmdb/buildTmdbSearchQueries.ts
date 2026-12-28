import {
  extractYear,
  filmProgrammes,
  getMovieTitleCandidates,
  getScreenedPerformance,
  normalizeForComparison,
  normalizeMovieTitle,
  normalizeTitleOrdinals,
  prepareMovieTitle,
  sanitizeWhitespace,
} from "@waslaeuftin/core";

// Read only known film-detail paths. A slug supplies a query, never an
// official alias, and we never fetch the URL supplied by the provider.
export const filmPageQuery = (url: string, year: number) => {
  const cineman =
    /^https:\/\/www\.cineman\.ch\/movie\/(\d{4})\/([A-Za-z0-9]+)\/?$/.exec(url);
  if (cineman && Number(cineman[1]) === year)
    return cineman[2]!.replace(/(?<=[a-z])(?=[A-Z0-9])|(?<=\d)(?=[A-Z])/g, " ");
  return /^https:\/\/www\.yorck\.de\/filme\/([a-z0-9-]+)\/?$/
    .exec(url)?.[1]
    ?.replaceAll("-", " ");
};

// For a failed metadata search only. Never remove an article to bypass a
// conflicting subtitle. A single extra letter inside a subtitle word is
// repairable only if exactly one complete title on the page supports it.
export const providerTitleVariant = (title: string, results: string[]) => {
  const variant = title
    .replace(/\s+\(\d+ Years\)$/i, "")
    .replace(/ (?:and|et) /gi, " & ")
    .replace(/^(.+?), (die|das|der)(?= - |$)/i, "$2 $1")
    .replace(/\bL\.A\.$/, "Los Angeles")
    .replace(/ I$/, " - Teil 1");
  if (variant !== title) return variant;
  if (!/[:–—-]/.test(title)) return title.replace(/^The (?=\S+\s+\S)/i, "");

  const [base, subtitle, extra] = title.split(" - ");
  if (!base || !subtitle || extra !== undefined || subtitle.length < 10)
    return title;
  const corrections = new Set<string>();
  for (const match of subtitle.matchAll(/(?<=\p{L})\p{L}(?=\p{L})/gu)) {
    const corrected =
      subtitle.slice(0, match.index) +
      subtitle.slice(match.index + match[0].length);
    corrections.add(`${base} - ${corrected}`.toLowerCase());
  }
  const supported = new Set(
    results.filter((name) => corrections.has(name.toLowerCase())),
  );
  return supported.size === 1 ? [...supported][0]! : title;
};

// Search variants are hypotheses. The matcher verifies them against each
// candidate, retaining the full listing even when a shorter query succeeds.
export const buildTmdbSearchQueries = (
  title: string,
  suppliedOriginal?: string,
) => {
  const originalTitle = prepareMovieTitle(title);
  const { normalizedTitle, tags } = normalizeMovieTitle(originalTitle);
  const performance = getScreenedPerformance(title);
  const festival = tags.some((tag) => /^(?:FFF|PFF)\d{2}$/i.test(tag));
  const programmes = filmProgrammes.filter(({ label }) =>
    tags.some((tag) => tag.toLowerCase() === label.toLowerCase()),
  );
  const presentationBase =
    normalizedTitle.match(/^(?:[1-9][05]|100) Jahre (\S+ .+)$/i)?.[1] ??
    normalizedTitle.match(/^(.+ \S+) - Eine wahre Geschichte$/i)?.[1] ??
    normalizedTitle.match(
      /^(.+) (?:- Director'?s Cut|\(Director'?s Cut\))$/i,
    )?.[1];
  const bilingual = normalizedTitle
    .match(/^([^\[\]]+) \[([^\[\]]+)\]$/)
    ?.slice(1);
  const parts = normalizedTitle.split(/\s+[-–—]\s+|:\s*/);
  const [first, second] = parts.map(normalizeTitleOrdinals);
  const directorPrefix = tags.some((tag) => /^with live orchestra$/i.test(tag))
    ? normalizedTitle.match(/^(\p{Lu}[\p{L}-]+)'s (.+)$/u)
    : null;
  const castPrefix = normalizedTitle.match(
    /^(\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}'-]+){1,2}): (.+)$/u,
  );
  const roman: Record<string, string> = {
    "1": "I",
    "2": "II",
    "3": "III",
    "4": "IV",
    "5": "V",
    "6": "VI",
    "7": "VII",
    "8": "VIII",
    "9": "IX",
    "10": "X",
  };
  const variants = [
    normalizedTitle,
    normalizedTitle.replace(
      /\b([1-9]|10)\b/,
      (number) => roman[number] ?? number,
    ),
    ...getMovieTitleCandidates(normalizedTitle).slice(1),
    originalTitle,
  ];

  const queries = Array.from(
    new Set(
      variants
        .map((query) => sanitizeWhitespace(query))
        .filter((query) => query.length >= 2),
    ),
  ).slice(0, 4);
  if (!performance) {
    for (const query of [
      presentationBase,
      castPrefix?.[2],
      directorPrefix?.[2],
      ...(bilingual ?? []),
    ]) {
      if (query && !queries.includes(query)) queries.push(query);
    }
  }
  if (suppliedOriginal && !queries.includes(suppliedOriginal))
    queries.push(suppliedOriginal);
  return {
    queries,
    performance,
    presentationBase,
    bilingual,
    parts,
    first,
    second,
    directorPrefix,
    castPrefix,
    marketingBase: normalizedTitle.match(/^(.+)\s+-\s+Der Film!?$/i)?.[1],
    normalizedMovieTitleForSearch: normalizedTitle,
    normalizedTitle: normalizeForComparison(normalizedTitle),
    // Bare numbers can belong to the film title (2001: A Space Odyssey).
    titleYear: extractYear(title.match(/\((?:19|20)\d{2}\)/)?.[0] ?? ""),
    isProgramme:
      /\b(?:trilogie|trilogy|double feature)\b|\b(?:triple|marathon)\s*(?:\([^)]*\))?\s*$|\b\d{1,2}\s*[+-]\s*\d{1,2}\b/i.test(
        originalTitle,
      ),
    festival,
    retrospective: programmes.some((p) => p.retrospective),
    programmeAliases: programmes.flatMap((p) => p.aliases ?? []),
    requireFullTitle: Boolean(
      bilingual ||
      festival ||
      programmes.length ||
      tags.some((tag) =>
        /^(?:Stummfilmkonzert mit .+|with live orchestra)$/i.test(tag),
      ),
    ),
    extended: tags.some((tag) => /^extended(?: version| edition)?$/i.test(tag)),
  };
};
