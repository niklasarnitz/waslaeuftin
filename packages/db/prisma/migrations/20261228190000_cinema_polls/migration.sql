CREATE TABLE "CinemaPoll" (
    "id" TEXT PRIMARY KEY,
    "ownerHash" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "showingIds" INTEGER[] NOT NULL,
    "chosenId" INTEGER,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "CinemaPoll_expiresAt_idx" ON "CinemaPoll"("expiresAt");

CREATE TABLE "CinemaBallot" (
    "pollId" TEXT NOT NULL REFERENCES "CinemaPoll"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "voterHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "yes" INTEGER[] NOT NULL,
    "maybe" INTEGER[] NOT NULL,
    "no" INTEGER[] NOT NULL,
    PRIMARY KEY ("pollId", "voterHash")
);
