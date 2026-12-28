import { createHash } from "node:crypto";

import { classifySneakTitle } from "@waslaeuftin/core";

export interface ScreeningRow {
  id: number;
  cinemaId: number;
  movieId: number;
  movieName: string;
  tmdbMovieId: number | null;
  dateTime: Date;
  rawMovieName: string;
  sourceProvider: string | null;
  providerFilmId: string | null;
  providerSessionId: string;
  showingAdditionalData: string[];
}

// conflict: stored identities contradict each other.
// candidate: suspicious, but the stored data cannot settle it.
// parallel: distinct sessions of one provider, normally separate auditoriums.
type Status = "conflict" | "candidate" | "parallel";

const MAX_LISTED_IDS = 20;

const redact = (text: string) =>
  text.replace(/(?:https?:\/\/|www\.)\S+/gi, "[url]");

// Several adapters use the booking URL as session ID, so never print one.
const fingerprint = (value: string) =>
  `sha256:${createHash("sha256").update(value).digest("hex").slice(0, 16)}`;

const filmLabel = (filmId: string | null) =>
  filmId && /[/?]/.test(filmId) ? fingerprint(filmId) : filmId;

const describeShowing = (row: ScreeningRow) => ({
  showingId: row.id,
  movieId: row.movieId,
  movieName: redact(row.movieName),
  tmdbMovieId: row.tmdbMovieId,
  rawMovieName: redact(row.rawMovieName),
  provider: row.sourceProvider,
  providerFilmId: filmLabel(row.providerFilmId),
  session: row.providerSessionId ? fingerprint(row.providerSessionId) : null,
  tags: row.showingAdditionalData.map(redact),
});

const classifyPair = (
  a: ScreeningRow,
  b: ScreeningRow,
): { status: Status; kind: string } | null => {
  const sameMovie = a.movieId === b.movieId;
  const sameProvider =
    a.sourceProvider !== null && a.sourceProvider === b.sourceProvider;
  const sameFilm =
    sameProvider && !!a.providerFilmId && a.providerFilmId === b.providerFilmId;
  const sameTitle = a.rawMovieName === b.rawMovieName;
  const bothSessions = !!a.providerSessionId && !!b.providerSessionId;
  const sameSession =
    bothSessions && a.providerSessionId === b.providerSessionId;

  if (sameProvider && sameSession)
    return { status: "conflict", kind: "same-session-different-movies" };
  if (sameProvider && bothSessions && sameMovie)
    return { status: "parallel", kind: "parallel-sessions-same-movie" };

  // Session IDs are only comparable within one known provider.
  const sessions = !bothSessions
    ? "missing-session"
    : sameProvider
      ? "parallel-sessions"
      : "incomparable-providers";
  if (sameMovie) return { status: "candidate", kind: `${sessions}-same-movie` };
  const unknownProvider = !a.sourceProvider || !b.sourceProvider;
  if (sameFilm || sameTitle || (sameSession && unknownProvider))
    return {
      // One unannounced programme can legitimately hide different films.
      status:
        sameFilm &&
        sameTitle &&
        !classifySneakTitle(a.rawMovieName).isUnannounced
          ? "conflict"
          : "candidate",
      kind: `${sessions}-different-movies`,
    };
  // Different films at the same time are ordinary multiplex programming.
  return null;
};

const groupBy = <K>(
  rows: ScreeningRow[],
  key: (row: ScreeningRow) => K | null,
) => {
  const groups = new Map<K, ScreeningRow[]>();
  for (const row of rows) {
    const value = key(row);
    if (value === null) continue;
    const group = groups.get(value);
    if (group) group.push(row);
    else groups.set(value, [row]);
  }
  return [...groups.values()];
};

const summarizeIdentities = (rows: ScreeningRow[]) =>
  groupBy(rows, (row) =>
    JSON.stringify([row.movieId, row.providerFilmId, row.rawMovieName]),
  ).map((group) => ({
    movieId: group[0]!.movieId,
    movieName: redact(group[0]!.movieName),
    tmdbMovieId: group[0]!.tmdbMovieId,
    providerFilmId: filmLabel(group[0]!.providerFilmId),
    rawMovieName: redact(group[0]!.rawMovieName),
    showingCount: group.length,
    showingIds: group.slice(0, MAX_LISTED_IDS).map((row) => row.id),
  }));

/** Findings for the upcoming listed screenings of exactly one cinema. */
export const findScreeningConflicts = (rows: ScreeningRow[]) => {
  const slotFindings = [];
  for (const slot of groupBy(rows, (row) => row.dateTime.getTime())) {
    for (const [index, a] of slot.entries()) {
      for (const b of slot.slice(index + 1)) {
        const result = classifyPair(a, b);
        if (!result) continue;
        slotFindings.push({
          ...result,
          cinemaId: a.cinemaId,
          dateTime: a.dateTime,
          allShowingIds: [a.id, b.id],
          // Identical tags give no auditorium evidence beyond the session IDs.
          identicalTags:
            JSON.stringify([...a.showingAdditionalData].sort()) ===
            JSON.stringify([...b.showingAdditionalData].sort()),
          showings: [describeShowing(a), describeShowing(b)],
        });
      }
    }
  }

  // Film IDs are scoped to one provider at one cinema, as in the resolver.
  const withFilm = rows.filter(
    (row) => row.sourceProvider && row.providerFilmId,
  );
  const identityFindings = [];
  for (const group of groupBy(withFilm, (row) =>
    JSON.stringify([row.sourceProvider, row.providerFilmId]),
  )) {
    if (new Set(group.map((row) => row.movieId)).size < 2) continue;
    const contradictory = groupBy(group, (row) => row.rawMovieName).some(
      (titleRows) =>
        new Set(titleRows.map((row) => row.movieId)).size > 1 &&
        !classifySneakTitle(titleRows[0]!.rawMovieName).isUnannounced,
    );
    identityFindings.push({
      status: contradictory ? ("conflict" as const) : ("candidate" as const),
      kind: "provider-film-different-movies",
      cinemaId: group[0]!.cinemaId,
      provider: group[0]!.sourceProvider,
      allShowingIds: group.map((row) => row.id),
      identities: summarizeIdentities(group),
    });
  }
  for (const group of groupBy(withFilm, (row) =>
    JSON.stringify([row.sourceProvider, row.rawMovieName]),
  )) {
    if (new Set(group.map((row) => row.providerFilmId)).size < 2) continue;
    // Versions, remakes and re-created provider entries all look like this.
    identityFindings.push({
      status: "candidate" as const,
      kind:
        new Set(group.map((row) => row.movieId)).size > 1
          ? "title-changed-film-id-different-movies"
          : "title-changed-film-id-same-movie",
      cinemaId: group[0]!.cinemaId,
      provider: group[0]!.sourceProvider,
      allShowingIds: group.map((row) => row.id),
      identities: summarizeIdentities(group),
    });
  }
  return [...slotFindings, ...identityFindings];
};

type Finding = ReturnType<typeof findScreeningConflicts>[number];

/** Counts everything, but keeps at most `limit` findings per status and kind. */
export const createConflictReport = (limit: number) => {
  const groups = new Map<
    string,
    {
      status: Status;
      kind: string;
      findingCount: number;
      showingCount: number;
      cinemaCount: number;
      omittedFindings: number;
      findings: Omit<Finding, "allShowingIds">[];
    }
  >();
  return {
    addCinema(rows: ScreeningRow[]) {
      const showingIds = new Map<string, Set<number>>();
      for (const { allShowingIds, ...finding } of findScreeningConflicts(
        rows,
      )) {
        const { status, kind } = finding;
        const key = `${status}:${kind}`;
        const group = groups.get(key) ?? {
          status,
          kind,
          findingCount: 0,
          showingCount: 0,
          cinemaCount: 0,
          omittedFindings: 0,
          findings: [],
        };
        groups.set(key, group);
        group.findingCount++;
        if (group.findings.length < limit) group.findings.push(finding);
        else group.omittedFindings++;
        const ids = showingIds.get(key) ?? new Set();
        for (const id of allShowingIds) ids.add(id);
        showingIds.set(key, ids);
      }
      for (const [key, ids] of showingIds) {
        groups.get(key)!.showingCount += ids.size;
        groups.get(key)!.cinemaCount++;
      }
    },
    result() {
      const order: Status[] = ["conflict", "candidate", "parallel"];
      return [...groups.values()].sort(
        (a, b) =>
          order.indexOf(a.status) - order.indexOf(b.status) ||
          a.kind.localeCompare(b.kind),
      );
    },
  };
};
