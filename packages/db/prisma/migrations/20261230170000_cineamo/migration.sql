ALTER TABLE "Cinema" ADD COLUMN "cineamoCinemaId" TEXT;
CREATE UNIQUE INDEX "Cinema_cineamoCinemaId_key" ON "Cinema"("cineamoCinemaId");

ALTER TABLE "Cinema"
  DROP CONSTRAINT "Cinema_native_provider_exclusive",
  ADD CONSTRAINT "Cinema_native_provider_exclusive" CHECK (
    num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "cineamoCinemaId",
      "uciCinemaId", "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "myVueCinemaId",
      "everymanCinemaId", "showcaseCinemaId", "picturehouseCinemaId", "theLightSlug",
      "irelandProvider") <= 1),
  ADD CONSTRAINT "Cinema_cineamo_country" CHECK (
    "cineamoCinemaId" IS NULL OR "country" = 'GERMANY');
