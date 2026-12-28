ALTER TABLE "Cinema"
  ADD COLUMN "irelandProvider" TEXT,
  ADD COLUMN "irelandCinemaId" TEXT,
  DROP CONSTRAINT "Cinema_uk_native_country",
  DROP CONSTRAINT "Cinema_native_provider_exclusive";

ALTER TABLE "Cinema"
  ADD CONSTRAINT "Cinema_uk_native_country" CHECK (
    num_nonnulls("everymanCinemaId", "showcaseCinemaId", "picturehouseCinemaId", "theLightSlug") = 0
    OR "country" = 'UNITED_KINGDOM'),
  ADD CONSTRAINT "Cinema_vue_country" CHECK (
    "myVueCinemaId" IS NULL OR "country" IN ('UNITED_KINGDOM', 'IRELAND')),
  ADD CONSTRAINT "Cinema_ireland_mapping" CHECK (
    ("irelandProvider" IS NULL AND "irelandCinemaId" IS NULL) OR
    ("country" = 'IRELAND' AND "irelandProvider" IS NOT NULL AND "irelandCinemaId" IS NOT NULL
      AND "irelandProvider" IN ('Omniplex', 'IMC', 'Arc', 'OdeonIE', 'MoviesAt', 'CineworldIE')
      AND btrim("irelandCinemaId") <> '')),
  ADD CONSTRAINT "Cinema_native_provider_exclusive" CHECK (
    num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "uciCinemaId",
      "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "myVueCinemaId", "everymanCinemaId",
      "showcaseCinemaId", "picturehouseCinemaId", "theLightSlug", "irelandProvider") <= 1);

CREATE UNIQUE INDEX "Cinema_irelandProvider_irelandCinemaId_key" ON "Cinema" ("irelandProvider", "irelandCinemaId");
