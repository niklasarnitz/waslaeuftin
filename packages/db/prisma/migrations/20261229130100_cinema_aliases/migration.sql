ALTER TABLE "Cinema" ADD COLUMN "canonicalCinemaId" INTEGER REFERENCES "Cinema"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Cinema_not_own_alias" CHECK ("canonicalCinemaId" <> "id");
