ALTER TABLE "Cinema"
  ADD COLUMN "odeonCinemaId" TEXT,
  ADD COLUMN "cineworldCinemaId" TEXT,
  ADD COLUMN "merlinSlug" TEXT,
  ADD COLUMN "picturedromeSlug" TEXT,
  ADD COLUMN "reelSlug" TEXT,
  ADD COLUMN "welshIndependentSlug" TEXT;

-- Leave the existing country and provider constraints in force for other mappings.
ALTER TABLE "Cinema" ADD CONSTRAINT "Cinema_welsh_provider_exclusive" CHECK (
  num_nonnulls("odeonCinemaId", "cineworldCinemaId", "merlinSlug", "picturedromeSlug",
    "reelSlug", "welshIndependentSlug") = 0 OR (
    "country" = 'UNITED_KINGDOM' AND
    num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "uciCinemaId",
      "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "myVueCinemaId", "everymanCinemaId",
      "showcaseCinemaId", "picturehouseCinemaId", "theLightSlug", "odeonCinemaId", "cineworldCinemaId",
      "merlinSlug", "picturedromeSlug", "reelSlug", "welshIndependentSlug") = 1));

CREATE UNIQUE INDEX "Cinema_odeonCinemaId_key" ON "Cinema" ("odeonCinemaId") WHERE "odeonCinemaId" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_cineworldCinemaId_key" ON "Cinema" ("cineworldCinemaId") WHERE "cineworldCinemaId" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_merlinSlug_key" ON "Cinema" ("merlinSlug") WHERE "merlinSlug" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_picturedromeSlug_key" ON "Cinema" ("picturedromeSlug") WHERE "picturedromeSlug" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_reelSlug_key" ON "Cinema" ("reelSlug") WHERE "reelSlug" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_welshIndependentSlug_key" ON "Cinema" ("welshIndependentSlug") WHERE "welshIndependentSlug" IS NOT NULL;
