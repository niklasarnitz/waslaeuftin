ALTER TABLE "Cinema"
  ADD COLUMN "denmarkProvider" TEXT,
  ADD COLUMN "denmarkCinemaId" TEXT,
  ADD CONSTRAINT "Cinema_denmark_mapping" CHECK (
    ("denmarkProvider" IS NULL AND "denmarkCinemaId" IS NULL) OR
    ("country" = 'DENMARK' AND "denmarkProvider" IS NOT NULL AND "denmarkCinemaId" IS NOT NULL
      AND "denmarkProvider" IN ('NordiskFilm', 'VueDK', 'MovieHouse', 'Integra', 'EBillet')
      AND btrim("denmarkCinemaId") <> ''
      AND num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "uciCinemaId",
        "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "cineStarCinemaId", "cineplexCinemaId",
        "cineplexxAtCinemaId", "cinfinityCinemaId", "premiumKinoSubdomain", "kinoHeldCinemasMetadataId",
        "cinemaxxVueCinemasMetadataId", "comtradaCineOrderMetadataId") = 0
      AND "isKinoTicketsExpress" IS NOT TRUE));

CREATE UNIQUE INDEX "Cinema_denmarkProvider_denmarkCinemaId_key" ON "Cinema" ("denmarkProvider", "denmarkCinemaId");
