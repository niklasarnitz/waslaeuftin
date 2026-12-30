ALTER TYPE "ProviderUpdateRunStatus" ADD VALUE 'PARTIAL';
ALTER TABLE "ProviderUpdateRun" ADD COLUMN "identityHolds" JSONB;
