-- Older clients stamped every cinema from one report with the same instant.
-- Carry only the last retained snapshot through the transition, with the
-- same expiry as the worker. Never infer favorites from popularity counts.
UPDATE "DeviceCinemaPopularity" AS profile
SET "isNearby" = true
FROM (
  SELECT "deviceId", MAX("lastSeenAt") AS reported
  FROM "DeviceCinemaPopularity"
  GROUP BY "deviceId"
  HAVING NOT bool_or("isFavorite" OR "isNearby")
) AS latest
WHERE profile."deviceId" = latest."deviceId"
  AND profile."lastSeenAt" = latest.reported
  AND latest.reported >= CURRENT_TIMESTAMP - INTERVAL '30 days';
