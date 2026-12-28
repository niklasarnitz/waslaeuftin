ALTER TABLE "Cinema"
  ADD COLUMN "italyProvider" TEXT,
  ADD COLUMN "italyCinemaId" TEXT,
  ADD CONSTRAINT "Cinema_italy_mapping" CHECK (
    ("italyProvider" IS NULL AND "italyCinemaId" IS NULL) OR
    ("country" = 'ITALY' AND "italyProvider" IS NOT NULL AND "italyCinemaId" IS NOT NULL
      AND "italyProvider" IN ('Webtic', '18tickets', '2Tickets', 'Cinebot', 'LiveTicket', 'TheSpace', 'UciItalia')
      AND btrim("italyCinemaId") <> ''
      AND num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "uciCinemaId",
        "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "myVueCinemaId", "everymanCinemaId",
        "showcaseCinemaId", "picturehouseCinemaId", "theLightSlug", "cineStarCinemaId",
        "cineplexCinemaId", "cineplexxAtCinemaId", "cinfinityCinemaId", "premiumKinoSubdomain",
        "cinemaxxVueCinemasMetadataId", "comtradaCineOrderMetadataId", "kinoHeldCinemasMetadataId") = 0
      AND "isKinoTicketsExpress" IS NOT TRUE));

CREATE UNIQUE INDEX "Cinema_italyProvider_italyCinemaId_key" ON "Cinema" ("italyProvider", "italyCinemaId");
