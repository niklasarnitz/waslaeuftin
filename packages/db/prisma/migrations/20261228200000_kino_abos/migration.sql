CREATE TABLE "KinoAbo" (
    "endpointHash" TEXT PRIMARY KEY,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "searches" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "refreshedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "KinoAbo_expiresAt_idx" ON "KinoAbo"("expiresAt");
CREATE INDEX "KinoAbo_refreshedAt_idx" ON "KinoAbo"("refreshedAt");
