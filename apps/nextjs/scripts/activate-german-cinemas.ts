// Dry run by default. Each programme is fetched before changing its owner.
import { mkdir, writeFile } from "node:fs/promises";

import type { ProviderCatalog } from "@waslaeuftin/cinema-providers/server";
import {
  getCineplexMovies,
  getKinoHeldMovies,
  getKinoTicketsExpressMovies,
} from "@waslaeuftin/cinema-providers/server";
import { Prisma } from "@waslaeuftin/db";
import { db } from "@waslaeuftin/db/client";
import {
  fetchNativeCinema,
  noNativeCinemaProvider,
} from "@waslaeuftin/helpers/catalogUpdater/nativeCinemaProviders";
import { reconcileProgramme } from "@waslaeuftin/helpers/catalogUpdater/persistProviderShowings";
import { resolveAndPersistCatalog } from "@waslaeuftin/helpers/catalogUpdater/resolveAndPersistCatalog";

// Reviewed 2026-12-29. Match both the local ID and previous external ID.
// Express location keys are independent of the public listing slug.
type Feed =
  "KinoHeld" | "Cineplex" | "KinoTicketsExpress" | "Cinetixx" | "Dolphin";
const feeds: [number, string, Feed, string, string?][] = [
  [627, "NDU1MzQ4NA", "KinoHeld", "NDcyNTU4OA", "tichelpark-cinemas-kleve"],
  [931, "MTgyNjQ4NA", "KinoHeld", "NDU4NDk5Ng", "foolskino"],
  [1677, "MTQ0OTU1Mg", "KinoHeld", "NDY5MDQ0MA", "thalia-kino-augsburg"],
  [880, "MTkwNDA1Mg", "KinoHeld", "NDYyODYyOA", "loft"],
  [397, "Q2luZW1hOjIzNA==", "Cineplex", "Q2luZW1hOjIyOTM="],
  [1199, "MzM5MzY", "Cinetixx", "1807805775"],
  [1811, "MTYwMzQ3Ng", "Cinetixx", "2751780608"],
  [1763, "MTYwNTkwMA", "Cinetixx", "1627459203"],
  [1222, "MTU3MzE3Ng", "Cinetixx", "134819047"],
  [1790, "MTYyMjg2OA", "Cinetixx", "1291751420"],
  [1180, "MTU5MDE0NA", "Cinetixx", "1089700575"],
  [1873, "MTcxNzQwNA", "Cinetixx", "2334020474"],
  // Current DFF and SPEKTRUM websites link these IDs despite old street numbers.
  [2095, "Mjc2Njk5Ng", "Cinetixx", "2038440885"],
  [2114, "MzYyNzUxNg", "Cinetixx", "2347177072"],
  [1870, "MTYzMzc3Ng", "Cinetixx", "1873179376"],
  [1735, "MTUzODAyOA", "Cinetixx", "3455897333"],
  [1815, "MTUxNTAwMA", "Cinetixx", "1828470834"],
  [1865, "MTY1MDc0NA", "Cinetixx", "2555861929"],
  [2183, "NDUzMTY2OA", "Cinetixx", "3111201386"],
  [1860, "MTY4ODMxNg", "Cinetixx", "2105142647"],
  [
    1028,
    "MTU5ODYyOA",
    "KinoTicketsExpress",
    "bad-brueckenau_rhoen-lichtspiele",
  ],
  [2500, "MjMwMDM3Ng", "KinoTicketsExpress", "bad-gandersheim_gandeon"],
  [2167, "NDM4NjIyOA", "KinoTicketsExpress", "beelitz_neues_lichtspielhaus"],
  [1753, "MTYzMTM1Mg", "KinoTicketsExpress", "freiburg-kandelhof"],
  [1834, "MTYzOTgzNg", "KinoTicketsExpress", "graefelfing-filmeck"],
  [1847, "MTcxMzc2OA", "KinoTicketsExpress", "hahnstaetten-kreml"],
  [2135, "Mzk3ODk5Ng", "KinoTicketsExpress", "corso-menden"],
  [1760, "MTY2NTI4OA", "KinoTicketsExpress", "metzingen_luna"],
  [1989, "MTY2ODkyNA", "KinoTicketsExpress", "muenchen-filmmuseum"],
  [2948, "Q2luZW1hOjMxNg==", "KinoTicketsExpress", "dampfsaeg"],
  [1779, "MTU2MjI2OA", "KinoTicketsExpress", "zentral-theater-spenge"],
  [1869, "Nzk4NzA4", "KinoTicketsExpress", "zeli-kino-zetel"],
  [1666, "MTU5NjIwNA", "KinoTicketsExpress", "stadtkino_alfeld"],
  [1682, "OTQ2NTcy", "KinoTicketsExpress", "regen_cinepalast"],
  [1776, "NTM0NDky", "KinoTicketsExpress", "leck-deli"],
  [1692, "MTY4MzQ2OA", "KinoTicketsExpress", "kulturhaus-pritzwalk"],
  [1757, "MTcwMDQzNg", "KinoTicketsExpress", "templin-mkc"],
  [1684, "MTUxMzc4OA", "KinoTicketsExpress", "genthin-union"],
  [1204, "MTU3NDM4OA", "KinoTicketsExpress", "ringkino-nuerburg"],
  [1089, "MTU1NzQyMA", "Dolphin", "xinedome.de"],
  [1639, "OTU2MjY4", "Dolphin", "kino-center-nastaetten.de"],
  [1707, "ODgxMTI0", "Dolphin", "linden-theater.de"],
  // Use the Plön record with the correct coordinates and #897's live feed.
  [2936, "Q2luZW1hOjIzOA==", "KinoHeld", "NDk2OTI", "astra-filmtheater-ploen"],
  [1842, "MTI5OTI2NA", "KinoHeld", "MTI5OTI2NA"],
  [1699, "MTI2MjkwNA", "KinoHeld", "MTI2MjkwNA"],
  [1903, "MTAzNzQ3Mg", "KinoHeld", "MTAzNzQ3Mg"],
  [901, "OTk3NDc2", "KinoHeld", "OTk3NDc2"],
  [1910, "MTA0NTk1Ng", "KinoHeld", "MTA0NTk1Ng"],
];

// Use the venue coordinates from Cineplex (Baunatal) and Kinoheld. Their
// postcode-based city names can refer to a different town in the district.
const towns = new Map<number, [string, number, number]>([
  [397, ["Baunatal", 51.2559, 9.4125]],
  [1776, ["Leck", 54.77158, 8.974437]],
  [1692, ["Pritzwalk", 53.153252, 12.17088]],
  [1757, ["Templin", 53.121868, 13.50774]],
  [1684, ["Genthin", 52.404503, 12.158339]],
  [1204, ["Nürburg", 50.333908, 6.94706]],
  [1639, ["Nastätten", 50.198692, 7.85878]],
]);
// Old links and historical showings stay attached to the original ID.
const aliases = [
  [1487, "MzI4NDUy", 331, "cineplex_aachen"],
  [139, undefined, 1616, "cinestar_bonn"],
  [897, "NDk2OTI", 2936, "astra_filmtheater_-_plön"],
  [396, "Q2luZW1hOjQ0", 1535, "cineplex_capitol"],
  [2147, "NDA0NDQ0NA", 2961, "filmtheater_am_sandwall_-_wyk_auf_föhr"],
  [1622, "MTg0NzA4OA", 361, "cineplex_freyung"],
  [2926, "Q2luZW1hOjIwOQ==", 945, "eulenspiegelkino_mölln"],
  [2141, "Mzk5MzU0MA", 1805, "karlstorkino"],
] as const;

const args = process.argv.slice(2);
const apply = args.includes("--apply");
if (args.some((arg) => arg !== "--apply"))
  throw new Error("Expected [--apply]");

const ids = [
  ...new Set([
    ...feeds.map(([id]) => id),
    ...aliases.flatMap(([id, , target]) => [id, target]),
  ]),
].sort((a, b) => a - b);
const snapshot = (tx: Prisma.TransactionClient) =>
  tx.cinema.findMany({
    where: { id: { in: ids }, country: "GERMANY" },
    include: { kinoHeldCinemasMetadata: true, city: true },
    orderBy: { id: "asc" },
  });

try {
  const before = await snapshot(db);
  if (before.length !== ids.length) throw new Error("Missing German cinemas");
  const byId = new Map(before.map((c) => [c.id, c]));
  const source = (id: number) => {
    const c = byId.get(id)!;
    const keys = [
      c.kinoHeldCinemasMetadata?.centerId,
      c.cineplexCinemaId,
      c.cinfinityCinemaId,
      c.isKinoTicketsExpress && (c.kinoTicketsExpressSlug ?? c.slug),
      c.cinemaxxVueCinemasMetadataId,
      c.comtradaCineOrderMetadataId,
      c.cineStarCinemaId,
      c.premiumKinoSubdomain,
      c.cineplexxAtCinemaId,
      ...Object.keys(noNativeCinemaProvider).map(
        (k) => c[k as keyof typeof noNativeCinemaProvider],
      ),
    ].filter(Boolean);
    if (keys.length > 1) throw new Error(`Multiple sources for ${id}`);
    return keys[0];
  };
  const changes = new Map<number, Prisma.CinemaUncheckedUpdateInput>();
  const detach = {
    kinoHeldCinemasMetadataId: null,
    cinfinityCinemaId: null,
    cineplexCinemaId: null,
  };
  for (const [id, old, target, slug] of aliases) {
    const current = byId.get(id)!;
    const destination = byId.get(target)!;
    if (
      destination.canonicalCinemaId ||
      destination.slug !== slug ||
      !source(target)
    )
      throw new Error(`Unexpected target ${target}`);
    if (current.canonicalCinemaId === target && !source(id)) continue;
    if (
      current.canonicalCinemaId ||
      source(id) !== old ||
      (id === 139 && current.slug !== "bonn_sternlichtspiele")
    )
      throw new Error(`Unexpected alias ${id}`);
    changes.set(id, { ...detach, canonicalCinemaId: target });
  }
  const catalogs: ProviderCatalog[] = [];
  const owners: Prisma.CinemaWhereInput[] = [];
  for (const [id, old, provider, key, shorty] of feeds) {
    const c = byId.get(id)!;
    const previous = source(id);
    const active = {
      KinoHeld: c.kinoHeldCinemasMetadata?.centerId,
      Cineplex: c.cineplexCinemaId,
      Cinetixx: c.cinetixxCinemaId,
      Dolphin: c.dolphinHost,
      KinoTicketsExpress: c.isKinoTicketsExpress && c.kinoTicketsExpressSlug,
    }[provider];
    if (c.canonicalCinemaId || (previous !== old && active !== key))
      throw new Error(`Unexpected source for ${id}`);
    const where = {
      KinoHeld: { kinoHeldCinemasMetadata: { centerId: key } },
      Cineplex: { cineplexCinemaId: key },
      Cinetixx: { cinetixxCinemaId: key },
      Dolphin: { dolphinHost: key },
      KinoTicketsExpress: {
        OR: [
          { kinoTicketsExpressSlug: key },
          {
            isKinoTicketsExpress: true,
            kinoTicketsExpressSlug: null,
            slug: key,
          },
        ],
      },
    }[provider];
    owners.push({ id: { notIn: id === 2936 ? [id, 897] : [id] }, ...where });
    const data: Prisma.CinemaUncheckedUpdateInput = { ...detach };
    let result: ProviderCatalog;
    switch (provider) {
      case "KinoHeld": {
        const meta =
          c.kinoHeldCinemasMetadata ?? byId.get(897)!.kinoHeldCinemasMetadata;
        if (!meta || (!shorty && meta.centerId !== key))
          throw new Error(`Missing Kinoheld metadata ${id}`);
        result = await getKinoHeldMovies(id, {
          ...meta,
          centerId: key,
          centerShorty: shorty ?? meta.centerShorty,
        });
        break;
      }
      case "Cineplex":
        data.cineplexCinemaId = key;
        result = await getCineplexMovies([
          { cinemaId: id, cineplexCinemaId: key },
        ]);
        break;
      case "KinoTicketsExpress":
        data.isKinoTicketsExpress = true;
        data.kinoTicketsExpressSlug = key;
        result = await getKinoTicketsExpressMovies(id, key);
        break;
      case "Cinetixx":
      case "Dolphin": {
        const mapping =
          provider === "Dolphin"
            ? { dolphinHost: key }
            : { cinetixxCinemaId: key };
        Object.assign(data, mapping);
        result = await fetchNativeCinema(provider, { ...c, ...mapping });
      }
    }
    // Some feeds also return earlier screenings from the same business day.
    // Never reinterpret historical sessions under a replacement provider.
    const now = new Date();
    const future = result.showings.filter((s) => s.dateTime > now);
    if (
      !future.length ||
      result.provider !== provider ||
      result.movies.some((m) => m.cinemaId !== id || !m.name.trim()) ||
      result.showings.some(
        (s) =>
          s.cinemaId !== id ||
          s.provider !== provider ||
          !s.movieName.trim() ||
          !Number.isFinite(s.dateTime.getTime()),
      )
    )
      throw new Error(`Invalid or empty programme ${id}`);
    if (active !== key) changes.set(id, data);
    catalogs.push({
      ...result,
      showings: future,
      fetchedCinemaIds: [id],
      cinemaSourceKeys: { [id]: key },
    });
    console.info(
      id,
      c.name,
      towns.get(id)?.[0] ?? c.city.name,
      provider,
      key,
      future.length,
    );
  }
  const check = async (tx: Prisma.TransactionClient) => {
    const conflict = await tx.cinema.findFirst({ where: { OR: owners } });
    if (conflict) throw new Error(`Source already in use by ${conflict.id}`);
    const live = await tx.showing.findFirst({
      where: {
        cinemaId: { in: [...changes.keys()] },
        isListed: true,
        dateTime: { gte: new Date() },
      },
    });
    if (live)
      throw new Error(`Review new listings before switching ${live.cinemaId}`);
  };
  await check(db);
  console.info(`${catalogs.length} feeds; ${changes.size} mapping changes`);
  // This is a one-time activation. Subsequent refreshes belong to the runner.
  if (apply && changes.size) {
    await mkdir(".cache", { recursive: true });
    await writeFile(
      `.cache/german-cinemas-${Date.now()}.json`,
      JSON.stringify(before, null, 2),
      { flag: "wx", mode: 0o600 },
    );
    await resolveAndPersistCatalog(
      catalogs,
      undefined,
      async (rows, active, promotions) => {
        if (
          active.some((c) => c.failedCinemaIds?.length) ||
          feeds.some(
            ([id]) =>
              !rows.some(
                (row) =>
                  row.cinemaId === id && new Date(row.dateTime) > new Date(),
              ),
          )
        )
          throw new Error("Incomplete resolution; no feeds activated");
        return db.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT id FROM "Cinema" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
            if (JSON.stringify(await snapshot(tx)) !== JSON.stringify(before))
              throw new Error("Cinema changed during fetch");
            if (
              await tx.providerUpdateRun.count({
                where: { status: { in: ["QUEUED", "RUNNING"] } },
              })
            )
              throw new Error("Provider update in progress");
            await check(tx);
            for (const [id, data] of changes) {
              const feed = feeds.find(([cinemaId]) => cinemaId === id);
              if (feed?.[2] === "KinoHeld") {
                const meta = await tx.kinoHeldCinemasMetadata.create({
                  data: { centerId: feed[3], centerShorty: feed[4]! },
                });
                data.kinoHeldCinemasMetadataId = meta.id;
              }
              const town = towns.get(id);
              if (town) {
                const [name, latitude, longitude] = town;
                const city = await tx.city.upsert({
                  where: { name },
                  create: {
                    name,
                    slug: name.toLowerCase(),
                    country: "GERMANY",
                  },
                  update: {},
                });
                if (city.country !== "GERMANY")
                  throw new Error(`Wrong country for ${name}`);
                data.cityId = city.id;
                data.latitude = latitude;
                data.longitude = longitude;
              }
              await tx.cinema.update({ where: { id }, data });
            }
            return reconcileProgramme(
              tx,
              active,
              rows,
              promotions,
              "activation",
            );
          },
          { isolationLevel: "Serializable", timeout: 60000 },
        );
      },
    );
  }
} finally {
  await db.$disconnect();
}
