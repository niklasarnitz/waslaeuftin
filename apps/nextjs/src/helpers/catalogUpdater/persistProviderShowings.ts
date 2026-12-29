import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import { isDanishProvider } from "@waslaeuftin/cinema-providers/server";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import {
  isEnglishLanguageProvider,
  isItalyProvider,
  noNativeCinemaProvider,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { providerSourceKey } from "@waslaeuftin/helpers/catalogUpdater/providerSourceKey";

type Promotions = Map<Prisma.ShowingCreateManyInput, number>;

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

export const persistProviderShowings = async (
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>,
  promotions?: Promotions,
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
  const ids = [...cinemaIds];
  // Keep each cinema's withdrawals, replacement and freshness atomic. A large
  // provider must not spend one transaction's entire deadline on other venues.
  const counts = new Map<number, number>();
  for (const row of showings) {
    if (!cinemaIds.has(row.cinemaId))
      throw new Error("Showing outside provider catalogue");
    counts.set(row.cinemaId, (counts.get(row.cinemaId) ?? 0) + 1);
  }
  const total = { createdCount: 0, heldShowings: 0 };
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
    const result = await persistCinemaBatch(
      [...batch],
      modern,
      catalogs.map((catalog) => ({
        ...catalog,
        fetchedCinemaIds: catalog.fetchedCinemaIds?.filter((id) =>
          batch.has(id),
        ),
        completeCinemaPrograms: catalog.completeCinemaPrograms?.filter(
          (window) => batch.has(window.cinemaId),
        ),
        showings: catalog.showings.filter((row) => batch.has(row.cinemaId)),
      })),
      showings.filter((row) => batch.has(row.cinemaId)),
      assertOwner,
      promotions,
    );
    total.createdCount += result.createdCount;
    total.heldShowings += result.heldShowings;
  }
  return total;
};

const persistCinemaBatch = (
  ids: number[],
  modern: boolean,
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  assertOwner?: (tx: Prisma.TransactionClient) => Promise<void>,
  promotions?: Promotions,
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

      return reconcileProgramme(tx, catalogs, showings, promotions);
    },
    { timeout: 30_000 },
  );

// All adapters have already locked the cinemas and checked their source mapping.
export const reconcileProgramme = async (
  tx: Prisma.TransactionClient,
  catalogs: ProviderCatalog[],
  showings: Prisma.ShowingCreateManyInput[],
  promotions: Promotions = new Map(),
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
  } as const;
  type Slot = Pick<Prisma.ShowingCreateManyInput, keyof typeof select>;
  // Legacy rows may lack a session ID, so compare all parallel sessions at
  // one venue/time before choosing which rows can safely replace the old ones.
  type SlotGroup = {
    incoming: typeof showings;
    previous: Prisma.ShowingGetPayload<{ select: typeof select }>[];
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
  const held = new Map<number, Date[]>();
  const retained = new Map<number, number[]>();
  const admitted: typeof showings = [];
  let heldShowings = 0;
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
        group.previous.push(row);
      }
    }
    const protectedTimes: Date[] = [];
    const keptIds: number[] = [];
    for (const [timestamp, { incoming: group, previous }] of groups) {
      const time = new Date(timestamp);
      const unique: typeof showings = [];
      const conflict = group.some((row) => {
        const covered = coverage.some(
          (w) =>
            w.provider === row.sourceProvider &&
            time >= w.from &&
            (!w.to || time < w.to),
        );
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
          return !session || JSON.stringify(other) !== JSON.stringify(row);
        }
        unique.push(row);
        return previous.some((old) => {
          const sameSession =
            session &&
            old.providerSessionId === session &&
            old.sourceProvider === row.sourceProvider;
          if (
            sameSession &&
            old.providerFilmId &&
            row.providerFilmId &&
            !sameFilm(old)
          )
            return true;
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
          // Before session IDs were stored, these adapters already put the
          // ticket identifier in the booking URL. Require a unique pairing.
          const legacySession =
            !old.providerSessionId &&
            !!session &&
            !!row.providerFilmId &&
            old.sourceProvider === row.sourceProvider &&
            old.rawMovieName === row.rawMovieName &&
            !!row.bookingUrl &&
            old.bookingUrl === row.bookingUrl &&
            ((row.sourceProvider === "KinoTicketsExpress" &&
              row.bookingUrl === session) ||
              (row.sourceProvider === "Cinfinity" &&
                row.bookingUrl.endsWith(`/${session}`))) &&
            group.filter((s) => s.bookingUrl === row.bookingUrl).length === 1 &&
            previous.filter((s) => s.bookingUrl === row.bookingUrl).length ===
              1;
          return !(
            covered &&
            (sameSession || legacySession) &&
            old.providerFilmId === row.providerFilmId &&
            promotions.get(row) === old.movieId
          );
        });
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
      protectedTimes.push(time);
      heldShowings += group.length;
    }
    if (protectedTimes.length) held.set(cinemaId, protectedTimes);
    // Leave headroom under Prisma's 32,766 bind limit. For oversized feeds
    // the refresh below re-lists admitted sessions in the same transaction.
    if (keptIds.length && keptIds.length + protectedTimes.length < 32_000)
      retained.set(cinemaId, keptIds);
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
          notIn: held.get(window.cinemaId),
          ...(window.to ? { lt: window.to } : {}),
        },
      },
      data: { isListed: false },
    });
  }
  // A moved session can leave its original business day empty, with no
  // replacement window. Only the same provider, venue, film and session are
  // evidence for retiring that specific future slot outside a window.
  const replacements = admitted
    .filter(
      (row) =>
        (isEnglishLanguageProvider(row.sourceProvider ?? undefined) ||
          isItalyProvider(row.sourceProvider ?? undefined) ||
          isDanishProvider(row.sourceProvider ?? undefined)) &&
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
      AND (s."providerFilmId" = r."providerFilmId" OR
        (r."sourceProvider" = 'MoviesAt' AND r."providerFilmId" IS NULL
          AND s."providerFilmId" IS NULL AND s."movieId" = r."movieId"
          AND s."rawMovieName" = r."rawMovieName"))
      AND s."providerSessionId" = r."providerSessionId" AND s."dateTime" <> r."dateTime"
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
  return { createdCount, heldShowings };
};
