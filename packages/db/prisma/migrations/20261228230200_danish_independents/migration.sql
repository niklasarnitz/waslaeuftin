ALTER TABLE "Cinema"
  DROP CONSTRAINT "Cinema_denmark_mapping",
  ADD CONSTRAINT "Cinema_denmark_mapping" CHECK (
    ("denmarkProvider" IS NULL AND "denmarkCinemaId" IS NULL) OR
    ("country" = 'DENMARK' AND "denmarkProvider" IS NOT NULL AND "denmarkCinemaId" IS NOT NULL
      AND "denmarkProvider" IN ('NordiskFilm', 'VueDK', 'MovieHouse', 'Integra', 'EBillet',
        'ProTickets', 'AtlasDK', 'Glamsbjerg', 'HerlevTeaterbio', 'DanishLocal')
      AND btrim("denmarkCinemaId") <> ''
      AND num_nonnulls("yorckCinemaId", "cinetixxCinemaId", "cineprogBaseUrl", "uciCinemaId",
        "dieselKinoSlug", "starMovieSlug", "megaplexSlug", "cineStarCinemaId", "cineplexCinemaId",
        "cineplexxAtCinemaId", "cinfinityCinemaId", "premiumKinoSubdomain", "kinoHeldCinemasMetadataId",
        "cinemaxxVueCinemasMetadataId", "comtradaCineOrderMetadataId") = 0
      AND "isKinoTicketsExpress" IS NOT TRUE));
