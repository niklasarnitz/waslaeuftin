import { createHash, ECDH, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { db as prismaDb } from "@waslaeuftin/db";
import type { Search } from "@waslaeuftin/helpers/kinoAbo";
import { getHoursInTimeZone } from "@waslaeuftin/core/date";
import { PUSH_RETENTION_MS, searchKey } from "@waslaeuftin/helpers/savedSearch";

type Db = typeof prismaDb;
type Matches = (search: Search, now: Date) => Promise<{ id: number }[]>;
/** "unknown" may have been delivered and must never be retried. */
export type PushOutcome = "sent" | "gone" | "retry" | "unknown";
export type KinoAboSender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  message: { title: string; body: string },
) => Promise<PushOutcome>;

/**
 * `seen` is the baseline at subscription time. Later deliveries belong to the browser.
 * `period` is the last Berlin date handled for daily and weekly searches.
 */
type SearchState = {
  search: Search;
  seen: number[];
  period: string | null;
};

export const pushLanguageSchema = z.enum(["en", "de"]);
type PushLanguage = z.infer<typeof pushLanguageSchema>;
type DeliveryState = {
  states: SearchState[];
  delivered: number[];
  // Missing on legacy subscriptions, which were always German.
  language?: PushLanguage;
};

export const MAX_SEARCHES = 10;
const MAX_SUBSCRIPTIONS = 5_000;
const MAX_SEEN_PER_BROWSER = 30_000;
const RETRY_MS = 10 * 60_000;
const MAX_RETRY_MS = 86_400_000;

const PUSH_HOST =
  /^(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)+(?:push\.apple\.com|notify\.windows\.com))$/;

/** The server POSTs to this URL, so only browser vendors' hosts are allowed. */
export function isPushEndpoint(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    !url.hash &&
    PUSH_HOST.test(url.hostname)
  );
}

const key = (valid: (bytes: Buffer) => boolean) =>
  z
    .string()
    .max(100)
    .regex(/^[\w-]+={0,2}$/)
    .transform((value) => Buffer.from(value, "base64url"))
    .refine(valid)
    .transform((bytes) => bytes.toString("base64url"));

const isCurvePoint = (bytes: Buffer) => {
  if (bytes.length !== 65 || bytes[0] !== 4) return false;
  try {
    ECDH.convertKey(bytes, "prime256v1");
    return true;
  } catch {
    return false;
  }
};

export const subscriptionSchema = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine(isPushEndpoint)
    .transform((value) => new URL(value).href),
  // Up to the year 9999, the last one PostgreSQL and ISO dates agree on.
  expirationTime: z.number().positive().max(253_402_300_799_000).nullish(),
  keys: z.object({
    p256dh: key(isCurvePoint),
    auth: key((bytes) => bytes.length === 16),
  }),
});
type Subscription = z.infer<typeof subscriptionSchema>;

const sha256 = (value: string) => createHash("sha256").update(value);
const endpointHash = (endpoint: string) => sha256(endpoint).digest("hex");
const sameSecret = (a: Subscription["keys"], b: Subscription["keys"]) =>
  timingSafeEqual(
    sha256(`${a.p256dh}.${a.auth}`).digest(),
    sha256(`${b.p256dh}.${b.auth}`).digest(),
  );

const berlin = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});

/** Berlin date of the slot `now` falls into, or null outside any slot. */
function currentPeriod(frequency: Search["frequency"], now: Date) {
  const part = Object.fromEntries(
    berlin.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  if (frequency !== "daily" && frequency !== "weekly") return null;
  if (Number(part.hour) < 8) return null;
  if (frequency === "weekly" && part.weekday !== "Mon") return null;
  return `${part.year}-${part.month}-${part.day}`;
}

export async function deleteKinoAbo(db: Db, { endpoint, keys }: Subscription) {
  await db.kinoAbo.deleteMany({
    where: { endpointHash: endpointHash(endpoint), ...keys },
  });
}

/** Removes explicit IDs only, even if another tab has added other alerts. */
export async function removeKinoAboSearches(
  db: Db,
  subscription: Subscription,
  searchIds: string[],
): Promise<"saved" | "empty" | "forbidden" | "conflict"> {
  const id = endpointHash(subscription.endpoint);
  const remove = new Set(searchIds);
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await db.kinoAbo.findUnique({
      where: { endpointHash: id },
    });
    if (!existing) return "empty";
    if (!sameSecret(existing, subscription.keys)) return "forbidden";
    const history = existing.searches as DeliveryState;
    const states = history.states.filter(
      (state) => !remove.has(state.search.id),
    );
    if (states.length === history.states.length) return "saved";
    const where = { endpointHash: id, version: existing.version };
    const { count } = states.length
      ? await db.kinoAbo.updateMany({
          where,
          data: {
            searches: { ...history, states },
            version: { increment: 1 },
          },
        })
      : await db.kinoAbo.deleteMany({ where });
    if (count) return states.length ? "saved" : "empty";
  }
  return "conflict";
}

/**
 * Replaces the browser's searches. New or changed searches start with their
 * current results as already seen; unchanged ones keep their state, so saving
 * again neither repeats nor swallows alerts.
 */
export async function replaceKinoAbo(
  db: Db,
  subscription: Subscription,
  searches: Search[],
  matches: Matches,
  now = new Date(),
  language: PushLanguage = "de",
): Promise<"saved" | "forbidden" | "full" | "too-broad" | "conflict"> {
  const { endpoint, keys, expirationTime } = subscription;
  const id = endpointHash(endpoint);
  const active = searches.filter((search) => search.frequency !== "off");

  // The worker or another tab can write in between; start over if so.
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await db.kinoAbo.findUnique({
      where: { endpointHash: id },
    });
    if (existing && !sameSecret(existing, keys)) return "forbidden";
    if (!active.length) {
      await deleteKinoAbo(db, subscription);
      return "saved";
    }
    if (!existing && (await db.kinoAbo.count()) >= MAX_SUBSCRIPTIONS)
      return "full";

    const history = existing?.searches as DeliveryState | undefined;
    const previous = new Map(
      history?.states.map((state) => [state.search.id, state]),
    );
    const delivered = history?.delivered ?? [];
    const states: SearchState[] = [];
    const known = new Set(delivered);
    let added = false;
    for (const search of active) {
      const old = previous.get(search.id);
      let seen: number[] = [];
      if (search.frequency !== "weekly") {
        if (
          old &&
          old.search.frequency !== "weekly" &&
          searchKey(old.search) === searchKey(search)
        )
          seen = old.seen;
        else {
          added = true;
          seen = (await matches(search, now)).map((match) => match.id);
        }
        for (const id of seen) known.add(id);
        if (added && known.size > MAX_SEEN_PER_BROWSER) return "too-broad";
      }
      states.push({
        search,
        seen,
        period:
          old?.search.frequency === search.frequency
            ? old.period
            : currentPeriod(search.frequency, now),
      });
    }

    const data = {
      searches: { states, delivered, language },
      expiresAt: expirationTime ? new Date(expirationTime) : null,
      refreshedAt: now,
    };
    const { count } = existing
      ? await db.kinoAbo.updateMany({
          where: { endpointHash: id, version: existing.version },
          data: { ...data, version: { increment: 1 } },
        })
      : await db.kinoAbo.createMany({
          data: { ...data, endpointHash: id, endpoint, ...keys },
          skipDuplicates: true,
        });
    if (count) return "saved";
  }
  return "conflict";
}

/** Changes only language, preserving delivery history and concurrent claims. */
export async function updateKinoAboLanguage(
  db: Db,
  subscription: Subscription,
  language: PushLanguage,
): Promise<"saved" | "forbidden" | "conflict"> {
  const id = endpointHash(subscription.endpoint);
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await db.kinoAbo.findUnique({
      where: { endpointHash: id },
    });
    if (!existing) return "saved";
    if (!sameSecret(existing, subscription.keys)) return "forbidden";
    const history = existing.searches as DeliveryState;
    if (history.language === language) return "saved";
    const { count } = await db.kinoAbo.updateMany({
      where: { endpointHash: id, version: existing.version },
      data: {
        searches: { ...history, language },
        version: { increment: 1 },
      },
    });
    if (count) return "saved";
  }
  return "conflict";
}

const showings = (count: number) =>
  count === 1
    ? "Eine Vorstellung"
    : `${count.toLocaleString("de-DE")} Vorstellungen`;

// Lock screens show this text, so it only contains counts, never search terms.
function buildMessage(fresh: number, weekly: number, language: PushLanguage) {
  if (language === "en") {
    const body = [];
    if (fresh)
      body.push(
        fresh === 1
          ? "One new showtime matches your cinema alerts."
          : `${fresh.toLocaleString("en-GB")} new showtimes match your cinema alerts.`,
      );
    if (weekly)
      body.push(
        weekly === 1
          ? "One showtime in the next 7 days."
          : `${weekly.toLocaleString("en-GB")} showtimes in the next 7 days.`,
      );
    return {
      title: weekly ? "Your weekly cinema programme" : "New showtimes",
      body: body.join(" "),
    };
  }
  const body = [];
  if (fresh)
    body.push(
      fresh === 1
        ? "Eine neue Vorstellung passt zu deinen Kino-Abos."
        : `${fresh.toLocaleString("de-DE")} neue Vorstellungen passen zu deinen Kino-Abos.`,
    );
  if (weekly) body.push(`${showings(weekly)} im Programm der nächsten 7 Tage.`);
  return {
    title: weekly ? "Dein Kinoprogramm der Woche" : "Neue Vorstellungen",
    body: body.join(" "),
  };
}

type Row = Awaited<ReturnType<Db["kinoAbo"]["findMany"]>>[number];

async function deliver(
  db: Db,
  send: KinoAboSender,
  matches: Matches,
  now: Date,
  row: Row,
) {
  const { states, delivered, language = "de" } = row.searches as DeliveryState;
  const sent = new Set(delivered);
  const fresh = new Set<number>();
  const weekly = new Set<number>();
  let next: SearchState[] = [];
  let changed = false;
  for (const state of states) {
    const { search } = state;
    const period = currentPeriod(search.frequency, now);
    if (
      search.frequency !== "instant" &&
      (!period || period === state.period)
    ) {
      next.push(state);
      continue;
    }
    const seen = new Set(state.seen);
    for (const { id } of await matches(search, now)) {
      if (search.frequency === "weekly") weekly.add(id);
      else if (!seen.has(id) && !sent.has(id)) fresh.add(id);
    }
    if (period !== state.period) changed = true;
    next.push({ ...state, period });
  }
  if (!changed && !fresh.size) return false;

  if (fresh.size) {
    // Forget past showings only: a delisted one can reappear with the same ID.
    // Overlapping searches of this browser must not report a showing twice.
    const ids = [
      ...new Set([...delivered, ...states.flatMap((state) => state.seen)]),
    ];
    const stored = await db.$queryRaw<{ id: number; dateTime: Date }[]>`
      SELECT "id", "dateTime" FROM "Showing" WHERE "id" = ANY(${ids}::int[])`;
    const upcoming = new Set(
      stored.filter(({ dateTime }) => dateTime > now).map(({ id }) => id),
    );
    next = next.map((state) => ({
      ...state,
      seen: state.seen.filter((id) => upcoming.has(id)),
    }));
    for (const id of sent) if (!upcoming.has(id)) sent.delete(id);
    for (const id of fresh) sent.add(id);
  }

  // Record before sending: a crash may lose an alert but never repeats one.
  const claimed = { endpointHash: row.endpointHash, version: row.version + 1 };
  const { count } = await db.kinoAbo.updateMany({
    where: { endpointHash: row.endpointHash, version: row.version },
    data: {
      searches: { states: next, delivered: [...sent], language },
      version: claimed.version,
    },
  });
  if (!count || (!fresh.size && !weekly.size)) return false;

  const { endpoint, p256dh, auth } = row;
  const outcome = await send(
    { endpoint, keys: { p256dh, auth } },
    buildMessage(fresh.size, weekly.size, language),
  );
  if (outcome === "gone")
    await db.kinoAbo.deleteMany({
      where: { endpointHash: row.endpointHash, p256dh, auth },
    });
  else if (outcome === "retry")
    await db.kinoAbo.updateMany({
      where: claimed,
      data: {
        searches: { states, delivered, language },
        version: { increment: 1 },
        failures: { increment: 1 },
        retryAt: new Date(
          now.getTime() + Math.min(RETRY_MS * 2 ** row.failures, MAX_RETRY_MS),
        ),
      },
    });
  else if (outcome === "sent" && row.failures)
    await db.kinoAbo.updateMany({
      where: { endpointHash: row.endpointHash },
      data: { failures: 0, retryAt: null },
    });
  return outcome === "sent";
}

/** Removes stale subscriptions and sends at most one push per browser. */
export async function runKinoAbos(
  db: Db,
  send: KinoAboSender | null,
  matches: Matches,
  now = new Date(),
) {
  await db.kinoAbo.deleteMany({
    where: {
      OR: [
        { expiresAt: { lte: now } },
        { refreshedAt: { lt: new Date(now.getTime() - PUSH_RETENTION_MS) } },
      ],
    },
  });
  const result = { sent: 0, errors: 0 };
  // The seven-day window advances at midnight and the catalogue refreshes
  // overnight. Leave these matches unseen until the first morning check.
  const hour = getHoursInTimeZone(now);
  if (!send || hour < 8 || hour >= 22) return result;
  let after = "";
  for (;;) {
    const rows = await db.kinoAbo.findMany({
      where: {
        endpointHash: { gt: after },
        OR: [{ retryAt: null }, { retryAt: { lte: now } }],
      },
      orderBy: { endpointHash: "asc" },
      take: 5,
    });
    const last = rows.at(-1);
    if (!last) return result;
    after = last.endpointHash;
    for (const delivery of await Promise.allSettled(
      rows.map((row) => deliver(db, send, matches, now, row)),
    )) {
      if (delivery.status === "rejected") result.errors++;
      else if (delivery.value) result.sent++;
    }
  }
}
