ALTER TABLE "CinemaAccount" ADD COLUMN "preferences" JSONB;
ALTER TABLE "CinemaSession" ADD COLUMN "pollSync" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CinemaPoll" ADD COLUMN "accountId" TEXT REFERENCES "CinemaAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CinemaBallot" ADD COLUMN "accountId" TEXT REFERENCES "CinemaAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "CinemaPoll_accountId_idx" ON "CinemaPoll"("accountId");
CREATE UNIQUE INDEX "CinemaBallot_accountId_pollId_key" ON "CinemaBallot"("accountId", "pollId");
