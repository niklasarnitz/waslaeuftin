CREATE TABLE "CinemaAccount" (
  "id" TEXT PRIMARY KEY,
  "credentialId" TEXT NOT NULL UNIQUE,
  "publicKey" BYTEA NOT NULL,
  "counter" BIGINT NOT NULL,
  "movieIds" INTEGER[] NOT NULL
);

CREATE TABLE "CinemaSession" (
  "tokenHash" TEXT PRIMARY KEY,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "accountId" TEXT NOT NULL REFERENCES "CinemaAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "CinemaSession_accountId_idx" ON "CinemaSession"("accountId");
CREATE INDEX "CinemaSession_expiresAt_idx" ON "CinemaSession"("expiresAt");

CREATE TABLE "PasskeyChallenge" (
  "tokenHash" TEXT PRIMARY KEY,
  "challenge" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PasskeyChallenge_expiresAt_idx" ON "PasskeyChallenge"("expiresAt");
