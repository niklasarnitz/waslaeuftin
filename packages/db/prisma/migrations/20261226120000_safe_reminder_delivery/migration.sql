ALTER TABLE "DeviceCinemaPopularity"
  ADD COLUMN "isNearby" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "isFavorite" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Reminder"
  ADD COLUMN "deliveryState" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "reservedUntil" TIMESTAMP(3),
  ADD COLUMN "reservationId" TEXT,
  ADD COLUMN "deliveryAttempts" INTEGER NOT NULL DEFAULT 0;

-- Preserve already accepted reminders when upgrading.
UPDATE "Reminder" SET "deliveryState" = 'ACCEPTED' WHERE "notifiedAt" IS NOT NULL;

CREATE TABLE "ReminderPushAttempt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "reminderId" INTEGER NOT NULL REFERENCES "Reminder"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "state" TEXT NOT NULL,
  "ticketId" TEXT,
  "tokenHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nextReceiptAt" TIMESTAMP(3)
);
CREATE INDEX "Reminder_deliveryState_nextAttemptAt_id_idx" ON "Reminder"("deliveryState", "nextAttemptAt", "id");
CREATE INDEX "ReminderPushAttempt_state_nextReceiptAt_idx" ON "ReminderPushAttempt"("state", "nextReceiptAt");
