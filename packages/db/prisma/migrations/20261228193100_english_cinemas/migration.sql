ALTER TABLE "Cinema"
  ADD COLUMN "everymanCinemaId" TEXT,
  ADD COLUMN "showcaseCinemaId" TEXT,
  ADD COLUMN "picturehouseCinemaId" TEXT,
  ADD COLUMN "theLightSlug" TEXT;

-- Stop rather than activate or silently repurpose an old MyVue mapping.
ALTER TABLE "Cinema" DROP CONSTRAINT "Cinema_native_provider_exclusive";
ALTER TABLE "Cinema" ADD CONSTRAINT "Cinema_native_provider_exclusive"
  CHECK (num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "uciCinemaId",
    "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "myVueCinemaId", "everymanCinemaId",
    "showcaseCinemaId", "picturehouseCinemaId", "theLightSlug") <= 1);
ALTER TABLE "Cinema" ADD CONSTRAINT "Cinema_uk_native_country"
  CHECK (num_nonnulls("myVueCinemaId", "everymanCinemaId", "showcaseCinemaId",
    "picturehouseCinemaId", "theLightSlug") = 0 OR "country" = 'UNITED_KINGDOM');

CREATE UNIQUE INDEX "Cinema_myVueCinemaId_key" ON "Cinema" ("myVueCinemaId") WHERE "myVueCinemaId" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_everymanCinemaId_key" ON "Cinema" ("everymanCinemaId") WHERE "everymanCinemaId" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_showcaseCinemaId_key" ON "Cinema" ("showcaseCinemaId") WHERE "showcaseCinemaId" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_picturehouseCinemaId_key" ON "Cinema" ("picturehouseCinemaId") WHERE "picturehouseCinemaId" IS NOT NULL;
CREATE UNIQUE INDEX "Cinema_theLightSlug_key" ON "Cinema" ("theLightSlug") WHERE "theLightSlug" IS NOT NULL;
