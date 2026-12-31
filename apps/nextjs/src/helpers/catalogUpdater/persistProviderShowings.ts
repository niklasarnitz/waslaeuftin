import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import type { Movie, Showing } from "@waslaeuftin/db";
import { isDanishProvider } from "@waslaeuftin/cinema-providers/server";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import {
  isEnglishLanguageProvider,
  isItalyProvider,
  noNativeCinemaProvider,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { providerSourceKey } from "@waslaeuftin/helpers/catalogUpdater/providerSourceKey";
import { TmdbMatchEvaluationSchema } from "@waslaeuftin/types/TmdbMatchEvaluation";

type IdentityChange =
  | { promoteFrom: number }
  | {
      preserve: Pick<
        Prisma.ShowingCreateManyInput,
        | "movieId"
        | "matchEvaluation"
        | "matchEvaluatedAt"
        | "matcherVersion"
        | "sourceEvidence"
      >;
    };
export type IdentityChanges = Map<
  Prisma.ShowingCreateManyInput,
  IdentityChange
>;

export type IdentityHold = {
  cinemaId: number;
  dateTime: string;
  movieId: number;
  previousMovieId: number | null;
  reason: string;
};

/** Exact-slot refresh: a session must never reactivate another auditorium. */
const refreshShowingBatch = async (
  tx: Prisma.TransactionClient,
  rows: Prisma.ShowingCreateManyInput[],
) => {
  const result = await tx.showing.createMany({
    data: rows,
    skipDuplicates: true,
  });
  if (result.count === rows.length) return result.count;
  await tx.$executeRaw`
    UPDATE "Showing" AS s SET
      "isListed" = true,
      "rawMovieName" = incoming."rawMovieName",
      "bookingUrl" = incoming."bookingUrl",
      "showingAdditionalData" = incoming."showingAdditionalData",
      "sourceProvider" = incoming."sourceProvider",
      "providerFilmId" = incoming."providerFilmId",
      "sourceMetadata" = incoming."sourceMetadata",
      "sourceEvidence" = incoming."sourceEvidence",
      "matcherVersion" = incoming."matcherVersion",
      "matchEvaluatedAt" = incoming."matchEvaluatedAt",
      "matchEvaluation" = incoming."matchEvaluation",
      "updatedAt" = CURRENT_TIMESTAMP
    FROM jsonb_to_recordset(${JSON.stringify(rows.map((row) => ({ ...row, providerSessionId: row.providerSessionId ?? "" })))}::jsonb) AS incoming(
      "cinemaId" integer, "movieId" integer, "dateTime" timestamp(3),
      "rawMovieName" text, "bookingUrl" text, "showingAdditionalData" text[],
      "sourceProvider" text, "providerFilmId" text, "providerSessionId" text,
      "sourceMetadata" jsonb, "sourceEvidence" jsonb, "matcherVersion" integer,
      "matchEvaluatedAt" timestamp(3), "matchEvaluation" jsonb
    )
    WHERE s."cinemaId" = incoming."cinemaId"
      AND s."movieId" = incoming."movieId"
      AND s."dateTime" = incoming."dateTime"
      AND s."providerSessionId" = incoming."providerSessionId"
      AND (NOT s."isListed" OR
        (s."rawMovieName", s."bookingUrl", s."showingAdditionalData", s."sourceProvider",
         s."providerFilmId", s."sourceMetadata", s."sourceEvidence", s."matcherVersion",
         s."matchEvaluatedAt", s."matchEvaluation") IS DISTINCT FROM
        (incoming."rawMovieName", incoming."bookingUrl", incoming."showingAdditionalData", incoming."sourceProvider",
         incoming."providerFilmId", incoming."sourceMetadata", incoming."sourceEvidence", incoming."matcherVersion",
         incoming."matchEvaluatedAt", incoming."matchEvaluation"))
  `;
  return result.count;
};

// Keep each cinema's withdrawals, replacement and freshness atomic. A large
// provider must not spend one transaction's entire deadline on other venues.
export const splitCinemaBatches = (
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
) => {
  const ids = [
    ...new Set(
      catalogs.flatMap((catalog) => [
        ...(catalog.fetchedCinemaIds ?? []),
        ...catalog.showings.map((row) => row.cinemaId),
      ]),
    ),
  ];
  const counts = new Map<number, number>();
  for (const row of showings)
    counts.set(row.cinemaId, (counts.get(row.cinemaId) ?? 0) + 1);
  const batches: {
    ids: number[];
    catalogs: ProviderCatalog[];
    showings: Prisma.ShowingCreateManyInput[];
  }[] = [];
  let offset = 0;
  while (offset < ids.length) {
    const batch = new Set<number>();
    let size = 0;
    while (offset < ids.length && batch.size < 50) {
      const id = ids[offset]!;
      const count = counts.get(id) ?? 0;
      if (batch.size && size + count > 4000) break;
      batch.add(id);
      size += count;
      offset++;
    }
    batches.push({
      ids: [...batch],
      catalogs: catalogs.map((catalog) => ({
        ...catalog,
        fetchedCinemaIds: catalog.fetchedCinemaIds?.filter((id) =>
          batch.has(id),
        ),
        completeCinemaPrograms: catalog.completeCinemaPrograms?.filter(
          (window) => batch.has(window.cinemaId),
        ),
        withdrawnTickets: catalog.withdrawnTickets?.filter((ticket) =>
          batch.has(ticket.cinemaId),
        ),
        showings: catalog.showings.filter((row) => batch.has(row.cinemaId)),
      })),
      showings: showings.filter((row) => batch.has(row.cinemaId)),
    });
  }
  return batches;
};

export const persistProviderShowings = async (
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>,
  changes?: IdentityChanges,
) => {
  const modern = catalogs.some(
    (catalog) => catalog.cinemaSourceKeys || catalog.completeCinemaPrograms,
  );
  const cinemaIds = new Set(
    catalogs.flatMap((catalog) => [
      ...(catalog.fetchedCinemaIds ?? []),
      ...catalog.showings.map((row) => row.cinemaId),
    ]),
  );
  for (const catalog of catalogs) {
    if (
      catalog.completeCinemaPrograms?.some(
        (window) => !cinemaIds.has(window.cinemaId),
      )
    )
      throw new Error("Invalid complete cinema programme window");
  }
  if (showings.some((row) => !cinemaIds.has(row.cinemaId)))
    throw new Error("Showing outside provider catalogue");
  const identityHolds: IdentityHold[] = [];
  let createdCount = 0;
  for (const batch of splitCinemaBatches(catalogs, showings)) {
    const result = await persistCinemaBatch(
      batch.ids,
      modern,
      batch.catalogs,
      batch.showings,
      assertOwner,
      changes,
    );
    createdCount += result.createdCount;
    identityHolds.push(...result.identityHolds);
  }
  return { createdCount, heldShowings: identityHolds.length, identityHolds };
};

const persistCinemaBatch = (
  ids: number[],
  modern: boolean,
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>,
  changes?: IdentityChanges,
) =>
  db.$transaction(
    async (tx) => {
      await assertOwner?.(tx);
      await tx.$queryRaw`SELECT "id" FROM "Cinema" WHERE "id" IN (${Prisma.join(ids)}) ORDER BY "id" FOR UPDATE`;
      await tx.$queryRaw`SELECT m."id" FROM "KinoHeldCinemasMetadata" m JOIN "Cinema" c ON c."kinoHeldCinemasMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(ids)}) ORDER BY m."id" FOR UPDATE OF m`;
      await tx.$queryRaw`SELECT m."id" FROM "ComtradaCineOrderMetadata" m JOIN "Cinema" c ON c."comtradaCineOrderMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(ids)}) ORDER BY m."id" FOR UPDATE OF m`;
      await tx.$queryRaw`SELECT m."id" FROM "CinemaxxVueCinemasMetadata" m JOIN "Cinema" c ON c."cinemaxxVueCinemasMetadataId" = m."id" WHERE c."id" IN (${Prisma.join(ids)}) ORDER BY m."id" FOR UPDATE OF m`;
      const owned = modern
        ? await tx.cinema.findMany({
            where: { id: { in: ids } },
            include: {
              kinoHeldCinemasMetadata: true,
              comtradaCineOrderMetadata: true,
              cinemaxxVueCinemasMetadata: true,
            },
          })
        : [];
      for (const id of modern ? ids : []) {
        const cinema = owned.find((row) => row.id === id);
        const relevant = catalogs.filter(
          (catalog) =>
            catalog.fetchedCinemaIds?.includes(id) ||
            catalog.showings.some((row) => row.cinemaId === id),
        );
        if (
          !cinema ||
          relevant.some(
            (catalog) =>
              !catalog.provider ||
              !catalog.cinemaSourceKeys?.[id] ||
              catalog.cinemaSourceKeys[id] !==
                providerSourceKey(catalog.provider, cinema),
          )
        )
          throw new Error("Provider cinema mapping changed during refresh");
      }
      const kinoheldIds = [
        ...new Set(
          showings
            .filter((row) => row.sourceProvider === "KinoHeld")
            .map((row) => row.cinemaId),
        ),
      ];
      if (
        kinoheldIds.length &&
        (await tx.cinema.count({
          where: {
            id: { in: kinoheldIds },
            cinemaxxVueCinemasMetadataId: null,
            comtradaCineOrderMetadataId: null,
            ...noNativeCinemaProvider,
          },
        })) !== kinoheldIds.length
      )
        throw new Error(
          "Kinoheld cinema switched to a native provider during refresh",
        );

      return reconcileProgramme(tx, catalogs, showings, changes);
    },
    { timeout: 30_000 },
  );

/**
 * Kinoheld lists a venue's complete programme, so its current listing decides
 * which film a ticket shows. Only our own film match needs protection: a weaker
 * result must not replace a confirmed film.
 */
const replaceKinoHeld = (
  old: Pick<
    Showing,
    "movieId" | "rawMovieName" | "providerFilmId" | "providerSessionId"
  > & { movie: Pick<Movie, "tmdbMovieId"> },
  row: Prisma.ShowingCreateManyInput,
  change?: IdentityChange,
): "replace" | "keep-film" | "hold" => {
  if (old.movieId === row.movieId) return "replace";
  if (
    old.rawMovieName !== row.rawMovieName &&
    (!row.providerFilmId || old.providerFilmId !== row.providerFilmId)
  )
    return "replace";
  const evaluation = TmdbMatchEvaluationSchema.safeParse(row.matchEvaluation);
  if (!evaluation.success) return "hold";
  const { acceptedCandidate, decisionReason, rejectedCandidates, threshold } =
    evaluation.data;
  const confirmed = old.movie.tmdbMovieId;
  if (acceptedCandidate) {
    if (change && "promoteFrom" in change && change.promoteFrom === old.movieId)
      return "replace";
    // Rows without a session ID were matched by title alone.
    return !old.providerSessionId &&
      acceptedCandidate.confidence >= Math.max(0.9, threshold)
      ? "replace"
      : "hold";
  }
  if (!confirmed) return "replace";
  const rejected = rejectedCandidates?.find(
    (candidate) => candidate.tmdbMovieId === confirmed,
  );
  return (decisionReason === "insufficient-evidence" ||
    decisionReason === "identity-evidence-conflict") &&
    !rejected?.directorConflict &&
    !rejected?.titleConflict
    ? "keep-film"
    : "hold";
};

// These ticket systems number each screening once per cinema.
const hasTicketNumbers = (provider?: string | null) =>
  isEnglishLanguageProvider(provider ?? undefined) ||
  isItalyProvider(provider ?? undefined) ||
  isDanishProvider(provider ?? undefined);

// All adapters have already locked the cinemas and checked their source mapping.
export const reconcileProgramme = async (
  tx: Prisma.TransactionClient,
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  changes: IdentityChanges = new Map(),
  scope: "provider" | "venue" | "activation" = "provider",
) => {
  const now = Date.now();
  const windows = catalogs.flatMap((catalog) =>
    (catalog.completeCinemaPrograms ?? []).map((window) => {
      if (
        !catalog.provider ||
        !catalog.fetchedCinemaIds?.includes(window.cinemaId) ||
        !catalog.cinemaSourceKeys?.[window.cinemaId] ||
        !Number.isFinite(window.from.getTime()) ||
        (window.to &&
          (!Number.isFinite(window.to.getTime()) || window.to <= window.from))
      )
        throw new Error("Invalid complete cinema programme window");
      return {
        ...window,
        provider: catalog.provider,
        from: new Date(Math.max(window.from.getTime(), now)),
      };
    }),
  );

  const select = {
    id: true,
    cinemaId: true,
    movieId: true,
    dateTime: true,
    providerSessionId: true,
    bookingUrl: true,
    isListed: true,
    rawMovieName: true,
    sourceProvider: true,
    providerFilmId: true,
    movie: { select: { tmdbMovieId: true } },
  } as const;
  type Previous = Prisma.ShowingGetPayload<{ select: typeof select }>;
  type Slot = Pick<
    Prisma.ShowingCreateManyInput,
    Exclude<keyof typeof select, "movie">
  >;
  // Legacy rows may lack a session ID, so compare all parallel sessions at
  // one venue/time before choosing which rows can safely replace the old ones.
  type SlotGroup = {
    incoming: typeof showings;
    previous: Previous[];
  };
  const byCinema = new Map<number, Map<number, SlotGroup>>();
  for (const row of showings) {
    const times = byCinema.get(row.cinemaId) ?? new Map<number, SlotGroup>();
    const time = new Date(row.dateTime).getTime();
    const group = times.get(time) ?? { incoming: [], previous: [] };
    group.incoming.push(row);
    times.set(time, group);
    byCinema.set(row.cinemaId, times);
  }
  const sessionKey = (
    cinemaId: number,
    provider?: string | null,
    session?: string | null,
  ) => JSON.stringify([cinemaId, provider, session]);
  const keptLinks = new Map<string, string>();
  for (const catalog of catalogs)
    for (const row of catalog.showings)
      if (row.keepBookingUrlSuffix && row.providerSessionId)
        keptLinks.set(
          sessionKey(
            row.cinemaId,
            row.provider ?? catalog.provider,
            row.providerSessionId,
          ),
          row.keepBookingUrlSuffix,
        );
  // A ticket number names one screening, so the current time retires others.
  const ticketTimes = new Map<string, number>();
  for (const row of showings)
    if (
      hasTicketNumbers(row.sourceProvider) &&
      row.providerSessionId &&
      row.providerFilmId
    )
      ticketTimes.set(
        sessionKey(row.cinemaId, row.sourceProvider, row.providerSessionId),
        new Date(row.dateTime).getTime(),
      );
  const withdrawn = catalogs.flatMap(({ provider, withdrawnTickets = [] }) =>
    withdrawnTickets.map((ticket) => ({ ...ticket, provider })),
  );
  const withdrawnKeys = new Set(
    withdrawn.map((ticket) =>
      sessionKey(ticket.cinemaId, ticket.provider, ticket.providerSessionId),
    ),
  );
  const held = new Set<number>();
  const retained = new Map<number, number[]>();
  const admitted: typeof showings = [];
  // Showing ID whose confirmed film an unmatched listing keeps.
  const confirmedBy = new Map<(typeof showings)[number], number>();
  const identityHolds: IdentityHold[] = [];
  for (const [cinemaId, groups] of byCinema) {
    const times = [...groups.keys()];
    const coverage = windows.filter((w) => w.cinemaId === cinemaId);
    for (let offset = 0; offset < times.length; offset += 500) {
      const occupied = await tx.showing.findMany({
        where: {
          cinemaId,
          dateTime: {
            in: times.slice(offset, offset + 500).map((time) => new Date(time)),
          },
        },
        select,
      });
      for (const row of occupied) {
        const group = groups.get(row.dateTime.getTime())!;
        const suffix =
          keptLinks.size &&
          keptLinks.get(
            sessionKey(cinemaId, row.sourceProvider, row.providerSessionId),
          );
        if (suffix && row.bookingUrl?.endsWith(suffix))
          for (const next of group.incoming)
            if (
              next.sourceProvider === row.sourceProvider &&
              next.providerSessionId === row.providerSessionId
            )
              next.bookingUrl ??= row.bookingUrl;
        if (row.isListed === false) continue;
        const ticket = sessionKey(
          cinemaId,
          row.sourceProvider,
          row.providerSessionId,
        );
        if (withdrawnKeys.has(ticket)) continue;
        const currentTime = ticketTimes.get(ticket);
        if (currentTime !== undefined && currentTime !== row.dateTime.getTime())
          continue;
        group.previous.push(row);
      }
    }
    const protectedIds: number[] = [];
    const keptIds: number[] = [];
    for (const [timestamp, slot] of groups) {
      const time = new Date(timestamp);
      const coveredBy = (row: Slot) =>
        coverage.some(
          (w) =>
            w.provider === row.sourceProvider &&
            time >= w.from &&
            (!w.to || time < w.to),
        );
      // These adapters put the ticket identifier in the URL before we stored
      // session IDs. Check uniqueness across the entire slot before splitting.
      const legacySession = (old: Slot, row: Slot) =>
        !old.providerSessionId &&
        row.providerSessionId &&
        row.providerFilmId &&
        old.providerFilmId === row.providerFilmId &&
        old.sourceProvider === row.sourceProvider &&
        old.rawMovieName === row.rawMovieName &&
        row.bookingUrl &&
        old.bookingUrl === row.bookingUrl &&
        ((row.sourceProvider === "KinoTicketsExpress" &&
          row.bookingUrl === row.providerSessionId) ||
          (row.sourceProvider === "Cinfinity" &&
            row.bookingUrl.endsWith(`/${row.providerSessionId}`))) &&
        slot.incoming.filter((s) => s.bookingUrl === row.bookingUrl).length ===
          1 &&
        slot.previous.filter((s) => s.bookingUrl === row.bookingUrl).length ===
          1;
      // Isolate known sessions. Compare unpaired IDs together so a partial
      // feed cannot mistake a renamed session for an additional auditorium.
      const partitions = new Map<string, SlotGroup>();
      const provider = slot.incoming[0]!.sourceProvider;
      if (
        slot.incoming.every(
          (row) => row.providerSessionId && row.sourceProvider === provider,
        )
      ) {
        const unmatched: SlotGroup = { incoming: [], previous: [] };
        for (const old of slot.previous) {
          const session =
            old.providerSessionId ||
            slot.incoming.find(
              (row) => coveredBy(row) && legacySession(old, row),
            )?.providerSessionId;
          if (!session || old.sourceProvider !== provider) {
            partitions.clear();
            break;
          }
          if (!slot.incoming.some((row) => row.providerSessionId === session)) {
            unmatched.previous.push(old);
            continue;
          }
          const part = partitions.get(session) ?? {
            incoming: [],
            previous: [],
          };
          part.previous.push(old);
          partitions.set(session, part);
        }
        if (partitions.size || !slot.previous.length) {
          for (const row of slot.incoming) {
            const session = row.providerSessionId!;
            const part =
              partitions.get(session) ??
              (unmatched.previous.length
                ? unmatched
                : { incoming: [], previous: [] });
            part.incoming.push(row);
            partitions.set(part === unmatched ? "" : session, part);
          }
        }
      }
      if (!partitions.size) partitions.set("", slot);
      for (const { incoming: group, previous } of partitions.values()) {
        const unique: typeof showings = [];
        let reason = "Conflicting listings for the same session";
        let previousMovieId: number | null = null;
        const conflict = group.some((row) => {
          const covered = coveredBy(row);
          const sameFilm = (other: Slot) =>
            other.sourceProvider === row.sourceProvider &&
            other.providerFilmId &&
            row.providerFilmId
              ? other.providerFilmId === row.providerFilmId
              : other.rawMovieName === row.rawMovieName;
          const session = row.providerSessionId || "";
          for (const other of unique) {
            if (
              session &&
              other.providerSessionId &&
              other.providerSessionId !== session
            )
              continue;
            if (
              (!session || !other.providerSessionId) &&
              other.movieId !== row.movieId &&
              !sameFilm(other)
            )
              continue;
            // Missing IDs cannot distinguish simultaneous screenings. Never let
            // array order choose the winning auditorium or film.
            reason = "Conflicting listings for the same session";
            return !session || JSON.stringify(other) !== JSON.stringify(row);
          }
          unique.push(row);
          const conflicting = previous.find((old) => {
            reason = "Missing or changed screening ID";
            const sameSession =
              session &&
              old.providerSessionId === session &&
              old.sourceProvider === row.sourceProvider;
            if (
              covered &&
              session &&
              row.sourceProvider === "KinoHeld" &&
              (sameSession ||
                (!old.providerSessionId &&
                  (old.sourceProvider ?? "KinoHeld") === "KinoHeld"))
            ) {
              const change = replaceKinoHeld(old, row, changes.get(row));
              if (change === "keep-film") {
                const kept = confirmedBy.get(row);
                // Two different confirmed films cannot both be kept.
                if (
                  previous.some(
                    (s) => s.id === kept && s.movieId !== old.movieId,
                  )
                )
                  return true;
                confirmedBy.set(row, old.id);
              }
              reason = "Movie match changed without a verified replacement";
              return change === "hold";
            }
            if (
              sameSession &&
              old.providerFilmId &&
              row.providerFilmId &&
              !sameFilm(old)
            ) {
              // The cinema gave this ticket number to another film.
              if (
                hasTicketNumbers(row.sourceProvider) &&
                old.rawMovieName !== row.rawMovieName
              )
                return false;
              reason = "Provider film ID changed for the same session";
              return true;
            }
            if (
              session &&
              old.providerSessionId &&
              old.providerSessionId !== session
            ) {
              if (
                group.some((s) => s.providerSessionId === old.providerSessionId)
              )
                return false;
              if (old.movieId !== row.movieId) return sameFilm(old);
              // A partial feed cannot distinguish a renamed session from an
              // extra auditorium. Known sessions can still refresh their URLs.
              return (
                !covered &&
                !previous.some(
                  (s) =>
                    s.providerSessionId === session &&
                    s.sourceProvider === row.sourceProvider &&
                    s.movieId === row.movieId,
                )
              );
            }
            if (old.movieId === row.movieId)
              return (
                (old.providerSessionId ?? "") !== session &&
                (!session || !covered)
              );
            if (!sameSession && !sameFilm(old)) return false;
            // The ticket's current title decides which film it shows, and a
            // new match may always replace an unmatched listing.
            if (
              sameSession &&
              hasTicketNumbers(row.sourceProvider) &&
              (old.rawMovieName !== row.rawMovieName || !old.movie.tmdbMovieId)
            )
              return false;
            const verified = sameSession || legacySession(old, row);
            const change = changes.get(row);
            if (
              change &&
              "preserve" in change &&
              sameSession &&
              row.providerFilmId &&
              old.providerFilmId === row.providerFilmId &&
              old.rawMovieName === row.rawMovieName &&
              previous.length === 1 &&
              change.preserve.movieId === old.movieId
            ) {
              Object.assign(row, change.preserve);
              return false;
            }
            reason = verified
              ? "Movie match changed without a verified replacement"
              : "Cannot verify the original session";
            return !(
              (covered ||
                (sameSession && hasTicketNumbers(row.sourceProvider))) &&
              verified &&
              row.providerFilmId &&
              old.providerFilmId === row.providerFilmId &&
              change &&
              "promoteFrom" in change &&
              change.promoteFrom === old.movieId
            );
          });
          previousMovieId = conflicting?.movieId ?? null;
          return !!conflicting;
        });
        if (!conflict) {
          // Keep the exact listed rows. Missing parallel sessions must still be withdrawn.
          for (const old of previous) {
            if (
              unique.some(
                (row) =>
                  row.movieId === old.movieId &&
                  (row.providerSessionId ?? "") === old.providerSessionId,
              )
            )
              keptIds.push(old.id);
          }
          admitted.push(...unique);
          continue;
        }
        if (scope === "activation")
          throw new Error("Ambiguous programme during provider activation");
        // An elapsed identity can no longer be replaced, so leave the whole slot
        // untouched. It must not make a programme that is complete from now stale.
        if (
          timestamp < now &&
          group.every((row) =>
            coverage.some(
              (w) =>
                w.provider === row.sourceProvider &&
                w.from.getTime() === now &&
                (!w.to || w.to.getTime() > now),
            ),
          )
        )
          continue;
        held.add(cinemaId);
        protectedIds.push(...previous.map((old) => old.id));
        for (const row of group)
          identityHolds.push({
            cinemaId,
            dateTime: time.toISOString(),
            movieId: row.movieId,
            previousMovieId,
            reason,
          });
      }
    }
    // Leave headroom under Prisma's 32,766 bind limit. For oversized feeds
    // the refresh below re-lists admitted sessions in the same transaction.
    if (keptIds.length + protectedIds.length < 32_000)
      protectedIds.push(...keptIds);
    retained.set(cinemaId, protectedIds);
  }
  const kept = admitted.filter((row) => confirmedBy.has(row));
  for (let offset = 0; offset < kept.length; offset += 1000) {
    const rows = kept.slice(offset, offset + 1000);
    const films = new Map(
      (
        await tx.showing.findMany({
          where: { id: { in: rows.map((row) => confirmedBy.get(row)!) } },
          select: {
            id: true,
            movieId: true,
            sourceEvidence: true,
            matchEvaluation: true,
            matchEvaluatedAt: true,
            matcherVersion: true,
          },
        })
      ).map((film) => [film.id, film]),
    );
    for (const row of rows) {
      const film = films.get(confirmedBy.get(row)!)!;
      row.movieId = film.movieId;
      row.sourceEvidence = film.sourceEvidence ?? undefined;
      row.matchEvaluation = film.matchEvaluation ?? undefined;
      row.matchEvaluatedAt = film.matchEvaluatedAt;
      row.matcherVersion = film.matcherVersion;
    }
  }
  for (const window of windows) {
    const providers =
      window.provider === "ComtradaCineOrder"
        ? [window.provider, "KinoHeld", "Cinfinity"]
        : window.provider === "CinemaxxVue"
          ? [window.provider, "KinoHeld"]
          : [window.provider];
    await tx.showing.updateMany({
      where: {
        cinemaId: window.cinemaId,
        isListed: true,
        id: { notIn: retained.get(window.cinemaId) ?? [] },
        OR:
          scope === "provider"
            ? [{ sourceProvider: { in: providers } }, { sourceProvider: null }]
            : undefined,
        dateTime: {
          gte: window.from,
          ...(window.to ? { lt: window.to } : {}),
        },
      },
      data: { isListed: false },
    });
  }
  for (const { cinemaId, provider, providerSessionId } of withdrawn)
    await tx.showing.updateMany({
      where: {
        cinemaId,
        sourceProvider: provider,
        providerSessionId,
        isListed: true,
        dateTime: { gte: new Date(now) },
      },
      data: { isListed: false },
    });
  // A session can move to another time or film without a replacement window.
  // Its current listing retires every other future listing of that session.
  const replacements = admitted
    .filter(
      (row) =>
        hasTicketNumbers(row.sourceProvider) &&
        row.providerSessionId &&
        (row.providerFilmId ||
          // MoviesAt's alternative listings expose native performances, but
          // no native film ID. Composite listing IDs are not move evidence.
          (row.sourceProvider === "MoviesAt" &&
            /^[a-z0-9-]+\.admit-one\.eu:\d+$/.test(row.providerSessionId) &&
            row.rawMovieName)),
    )
    .map(
      ({
        cinemaId,
        movieId,
        rawMovieName,
        sourceProvider,
        providerFilmId,
        providerSessionId,
        dateTime,
      }) => ({
        cinemaId,
        movieId,
        rawMovieName,
        sourceProvider,
        providerFilmId,
        providerSessionId,
        dateTime,
      }),
    );
  if (replacements.length)
    await tx.$executeRaw`
    UPDATE "Showing" s SET "isListed" = false, "updatedAt" = CURRENT_TIMESTAMP
    FROM jsonb_to_recordset(${JSON.stringify(replacements)}::jsonb) AS r(
      "cinemaId" integer, "sourceProvider" text, "providerFilmId" text,
      "providerSessionId" text, "dateTime" timestamp(3),
      "movieId" integer, "rawMovieName" text)
    WHERE s."isListed" AND s."cinemaId" = r."cinemaId"
      AND s."sourceProvider" = r."sourceProvider"
      AND (r."providerFilmId" IS NOT NULL OR
        (r."sourceProvider" = 'MoviesAt' AND r."providerFilmId" IS NULL
          AND s."providerFilmId" IS NULL AND s."movieId" = r."movieId"
          AND s."rawMovieName" = r."rawMovieName"))
      AND s."providerSessionId" = r."providerSessionId"
      AND (s."dateTime" <> r."dateTime" OR s."movieId" <> r."movieId")
      AND s."dateTime" >= ${new Date(now).toISOString()}::timestamp(3)
  `;
  let createdCount = 0;
  for (let offset = 0; offset < admitted.length; offset += 1000)
    createdCount += await refreshShowingBatch(
      tx,
      admitted.slice(offset, offset + 1000),
    );
  // Fetch success is not the same as replacement completeness. A valid source
  // without a certified window may advance freshness, but never withdraw
  // unrelated slots (the exact moved-session evidence above is separate).
  const fresh = [
    ...new Set(
      catalogs.flatMap((catalog) =>
        catalog.cinemaSourceKeys ? (catalog.fetchedCinemaIds ?? []) : [],
      ),
    ),
  ].filter((id) => !held.has(id));
  if (fresh.length)
    await tx.cinema.updateMany({
      where: { id: { in: fresh } },
      data: { lastFetchedAt: new Date() },
    });
  return { createdCount, heldShowings: identityHolds.length, identityHolds };
};
