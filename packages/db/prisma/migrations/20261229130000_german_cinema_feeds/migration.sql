ALTER TABLE "Cinema" ADD COLUMN "kinoTicketsExpressSlug" TEXT, ADD COLUMN "dolphinHost" TEXT;
CREATE UNIQUE INDEX "Cinema_kinoTicketsExpressSlug_key" ON "Cinema"("kinoTicketsExpressSlug");
CREATE UNIQUE INDEX "Cinema_dolphinHost_key" ON "Cinema"("dolphinHost");
