import { z } from "zod";

export const RequestCinemaSchema = z.object({
  cinemaName: z
    .string()
    .trim()
    .min(1, "Die Eingabe darf nicht leer sein.")
    .max(120)
    .regex(/^[^\r\n]+$/, "Bitte nur eine Zeile eingeben."),
  city: z
    .string()
    .trim()
    .min(1, "Die Eingabe darf nicht leer sein.")
    .max(100)
    .regex(/^[^\r\n]+$/, "Bitte nur eine Zeile eingeben."),
  cinemaHomepageUrl: z
    .url({
      protocol: /^https?$/,
      error: "Bitte eine gültige HTTP- oder HTTPS-Adresse eingeben.",
    })
    .max(2048),
});

export const CinemaBySlugInputSchema = z.object({
  cinemaSlug: z.string(),
  cinemaId: z.number().int().positive().max(2147483647).optional(),
  date: z.coerce.date().optional(),
});

export const NearbyCinemasInputSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  maxDistanceKm: z.number().positive().max(250).default(20),
  date: z.coerce.date().optional(),
});

export const FavoriteMoviesInputSchema = z.object({
  cinemaIds: z.array(z.number().int().positive().max(2147483647)).max(500),
  tmdbMovieId: z.number().int().positive().max(2147483647).optional(),
  keepDayMetadata: z.boolean().optional(),
  date: z.coerce.date().optional(),
});

export const CitySlugSchema = z.string();
export const CityQuerySchema = z.string().max(200).optional();
export const CitySearchSchema = z.union([
  z.string().max(200),
  z.object({
    query: z.string().max(200),
    includeMovies: z.boolean().optional(),
    location: NearbyCinemasInputSchema.pick({
      latitude: true,
      longitude: true,
    }).optional(),
  }),
]);
export const CityIdSchema = z.number();

export const CityMoviesAndShowingsInputSchema = z.object({
  slug: z.string(),
  movieId: z.number().int().positive().max(2147483647).optional(),
  date: z.coerce.date().optional(),
});

export const RawLocationInputSchema = z
  .object({
    latitude: z.coerce.number().optional(),
    longitude: z.coerce.number().optional(),
    lat: z.coerce.number().optional(),
    lng: z.coerce.number().optional(),
    maxDistanceKm: z.coerce.number().optional(),
    radiusKm: z.coerce.number().optional(),
  })
  .transform((value) => ({
    latitude: value.latitude ?? value.lat,
    longitude: value.longitude ?? value.lng,
    maxDistanceKm: value.maxDistanceKm ?? value.radiusKm ?? 20,
  }));

export const LocationInputSchema = NearbyCinemasInputSchema.omit({
  date: true,
});

// ─── Reminders / push notifications ─────────────────────────────────────────

/** ISO 3166-1 alpha-2 country/region code used for TMDB upcoming queries. */
export const RegionSchema = z
  .string()
  .trim()
  .length(2)
  .transform((value) => value.toUpperCase())
  .catch("DE");

// A private bearer capability, not a public analytics identifier. Do not log it.
// Retain legacy IDs; requiring UUIDs would lock out installed clients.
export const DeviceIdSchema = z.string().min(1).max(128);

export const RegisterDeviceInputSchema = z.object({
  deviceId: DeviceIdSchema,
  expoPushToken: z.string().min(1).max(512).nullable().optional(),
  country: z
    .enum([
      "GERMANY",
      "AUSTRIA",
      "ITALY",
      "UNITED_KINGDOM",
      "IRELAND",
      "DENMARK",
    ])
    .optional(),
});

export const ReportNearbyCinemasInputSchema = z
  .object({
    deviceId: DeviceIdSchema,
    cinemaIds: z.array(z.number().int().positive()).max(200).optional(),
    favoriteCinemaIds: z.array(z.number().int().positive()).max(200).optional(),
  })
  .refine(
    (input) =>
      input.cinemaIds !== undefined || input.favoriteCinemaIds !== undefined,
  );

export const AddReminderInputSchema = z.object({
  deviceId: DeviceIdSchema,
  tmdbMovieId: z.number().int().positive(),
  title: z.string().trim().min(1).max(500),
  posterPath: z.string().min(1).max(1000).optional(),
});

export const RemoveReminderInputSchema = z.object({
  deviceId: DeviceIdSchema,
  tmdbMovieId: z.number().int().positive(),
});

export const GetRemindersInputSchema = z.object({
  deviceId: DeviceIdSchema,
});

export const UpcomingMoviesInputSchema = z.object({
  region: RegionSchema.optional(),
  language: z.enum(["en", "de"]).optional(),
});

export const MobileAnalyticsScreenSchema = z.enum([
  "home",
  "city",
  "cinema",
  "movie",
  "search",
  "upcoming",
  "reminders",
]);

export const MobileAnalyticsEventNameSchema = z.enum([
  "app-opened",
  "cinema-view",
  "city-view",
  "mobile-app-opened",
  "mobile-screen-viewed",
  "mobile-location-permission-result",
  "mobile-search-submitted",
  "mobile-reminder-toggled",
]);

export const MobileAnalyticsEventInputSchema = z.object({
  name: MobileAnalyticsEventNameSchema,
  platform: z.enum(["ios", "android"]).optional(),
  screen: MobileAnalyticsScreenSchema.optional(),
  slug: z.string().optional(),
  result: z.enum(["granted", "denied", "error"]).optional(),
  action: z.enum(["add", "remove"]).optional(),
  targetType: z.enum(["city", "cinema", "movie"]).optional(),
  resultCount: z.number().int().nonnegative().max(500).optional(),
});

export const NearbyCinemasForMovieInputSchema = NearbyCinemasInputSchema.extend(
  {
    tmdbMovieId: z.number().int().positive(),
  },
);

export const ProviderShowingSchema = z.object({
  dateTime: z.date(),
  bookingUrl: z.string().optional(),
  showingAdditionalData: z.array(z.string()).optional(),
});

export const MovieIdentityEvidenceSchema = z.object({
  releaseMarket: z.enum(["GB", "IE", "DK", "IT"]).optional(),
  tmdbId: z.number().int().positive().optional(),
  // A provider-verified film detail page, never a booking or venue URL.
  filmPageUrl: z.url().optional(),
  productionYear: z.number().int().min(1800).max(2100).optional(),
  germanTheatricalReleaseDate: z.iso.date().optional(),
  // Provider dates may refer to a festival, television or home release.
  catalogReleaseDate: z.iso.date().optional(),
  cast: z.array(z.string().trim().min(1)).optional(),
  writers: z.array(z.string().trim().min(1)).optional(),
  originalTitle: z.string().trim().min(1).optional(),
  director: z.string().trim().min(1).optional(),
  // Alternative complete credit claims from explicitly linked film sources,
  // not additional co-directors or guessed spelling variants.
  directorAlternatives: z.array(z.string().trim().min(1)).optional(),
  runtimeMinutes: z.number().int().positive().optional(),
  edition: z.literal("extended").optional(),
  // Explicit titles from an official, film-bound source. The source's complete
  // identity must still corroborate a candidate; these are not guessed aliases.
  officialTitleAliases: z
    .array(
      z.object({
        title: z.string().trim().min(1),
        originalTitle: z.string().trim().min(1),
        director: z.string().trim().min(1),
        productionYear: z.number().int().min(1800).max(2100),
        runtimeMinutes: z.number().int().positive(),
        sourceUrl: z.url(),
      }),
    )
    .optional(),
  youtubeTrailerIds: z
    .array(
      z
        .string()
        .length(11)
        .regex(/^[\w-]+$/),
    )
    .optional(),
});
export type MovieIdentityEvidence = z.infer<typeof MovieIdentityEvidenceSchema>;

export const ProviderMovieSchema = z.object({
  name: z.string(),
  providerFilmId: z.string().optional(),
  evidence: MovieIdentityEvidenceSchema.optional(),
});

export const ProviderMovieWithShowingsSchema = ProviderMovieSchema.extend({
  cinemaId: z.number(),
  showings: z.array(ProviderShowingSchema),
});

export type RequestCinemaFormData = z.infer<typeof RequestCinemaSchema>;
export type ProviderShowing = z.infer<typeof ProviderShowingSchema>;
export type ProviderMovieWithShowings = z.infer<
  typeof ProviderMovieWithShowingsSchema
>;
