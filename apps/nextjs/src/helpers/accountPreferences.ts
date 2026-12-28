import { z } from "zod";

import { FORMATS } from "@waslaeuftin/helpers/programmePreferences";

export const MIN_RADIUS_KM = 5;
export const MAX_RADIUS_KM = 100;
export const LANGUAGES = ["any", "de", "en", "ov", "omu"] as const;
export const RECOMMENDATION_SOURCES = ["include", "ignore"] as const;

const area = z.object({
  name: z.string().min(1).max(200),
  cityName: z.string().max(200),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusKm: z.number().min(MIN_RADIUS_KM).max(MAX_RADIUS_KM),
});
// One entry per cinema, so it can never be both pinned and excluded.
const cinema = z.object({
  id: z.int32().positive(),
  name: z.string().max(200),
  choice: z.enum(["pin", "exclude"]),
});
const genre = z.string().min(1).max(100);
const values = z.object({
  language: z.enum(LANGUAGES).optional(),
  format: z.enum(FORMATS).optional(),
  source: z.enum(RECOMMENDATION_SOURCES).optional(),
  view: z.enum(["films", "times"]).optional(),
  sort: z.enum(["popularity", "name"]).optional(),
});

const MAX = { areas: 100, cinemas: 1000, genres: 100 };
export const accountPreferences = z.object({
  areas: z.array(area).max(MAX.areas),
  cinemas: z.array(cinema).max(MAX.cinemas),
  genres: z.array(genre).max(MAX.genres),
  values,
});
export type AccountPreferences = z.infer<typeof accountPreferences>;

const edits = <T extends z.ZodType>(item: T, max: number) =>
  z.object({
    set: z.array(item).max(max),
    remove: z.array(z.string().max(500)).max(max),
  });
/** What one browser changed since its last sync. An `initial` change holds
 * everything it has and only fills gaps in the account. */
export const preferenceChange = z.object({
  initial: z.boolean(),
  areas: edits(area, MAX.areas),
  cinemas: edits(cinema, MAX.cinemas),
  genres: edits(genre, MAX.genres),
  values,
});
export type PreferenceChange = z.infer<typeof preferenceChange>;

/** Area IDs differ between browsers; the name and place identify an area. */
export const areaKey = (item: z.infer<typeof area>) =>
  `${item.latitude},${item.longitude},${item.name.toLowerCase()}`;
const cinemaKey = (item: z.infer<typeof cinema>) => String(item.id);
const genreKey = (item: string) => item;

/** Keeps every valid entry and drops the rest. */
export function parsePreferences(input: unknown): AccountPreferences {
  const stored = (input ?? {}) as Partial<Record<string, unknown>>;
  const list = <T>(schema: z.ZodType<T>, items: unknown) =>
    (Array.isArray(items) ? items : []).flatMap((item) => {
      const result = schema.safeParse(item);
      return result.success ? [result.data] : [];
    });
  const chosen = (stored.values ?? {}) as Partial<Record<string, unknown>>;
  return {
    areas: list(area, stored.areas),
    cinemas: list(cinema, stored.cinemas),
    genres: list(genre, stored.genres),
    values: Object.fromEntries(
      Object.entries(values.shape).flatMap(([key, schema]) => {
        const { data } = schema.safeParse(chosen[key]);
        return data === undefined ? [] : [[key, data]];
      }),
    ),
  };
}

function mergeList<T>(
  stored: T[],
  change: { set: T[]; remove: string[] },
  keyOf: (item: T) => string,
  initial: boolean,
) {
  const items = new Map(stored.map((item) => [keyOf(item), item]));
  for (const key of change.remove) items.delete(key);
  for (const item of change.set)
    if (!initial || !items.has(keyOf(item))) items.set(keyOf(item), item);
  return [...items.values()];
}

/** Applies one browser's change to the account. Throws if the result exceeds
 * the limits: cutting it off would delete the rest in every browser. */
export function mergePreferences(
  stored: unknown,
  change: PreferenceChange,
): AccountPreferences {
  const current = parsePreferences(stored);
  const { initial } = change;
  return accountPreferences.parse({
    areas: mergeList(current.areas, change.areas, areaKey, initial),
    cinemas: mergeList(current.cinemas, change.cinemas, cinemaKey, initial),
    genres: mergeList(current.genres, change.genres, genreKey, initial),
    values: initial
      ? { ...change.values, ...current.values }
      : { ...current.values, ...change.values },
  });
}

function diffList<T>(before: T[], after: T[], keyOf: (item: T) => string) {
  const known = new Map(
    before.map((item) => [keyOf(item), JSON.stringify(item)]),
  );
  const kept = new Set(after.map(keyOf));
  return {
    set: after.filter(
      (item) => known.get(keyOf(item)) !== JSON.stringify(item),
    ),
    remove: [...known.keys()].filter((key) => !kept.has(key)),
  };
}

/** The change that turns `before` into `after`; both must be parsed. */
export const diffPreferences = (
  before: AccountPreferences,
  after: AccountPreferences,
): PreferenceChange => ({
  initial: false,
  areas: diffList(before.areas, after.areas, areaKey),
  cinemas: diffList(before.cinemas, after.cinemas, cinemaKey),
  genres: diffList(before.genres, after.genres, genreKey),
  values: Object.fromEntries(
    Object.entries(after.values).filter(
      ([key, value]) =>
        before.values[key as keyof typeof before.values] !== value,
    ),
  ),
});
