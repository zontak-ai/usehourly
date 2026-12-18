-- Time from an AI assistant can wait as a draft (with optional proof lines) until the owner confirms it, and a token can be limited to drafts.
-- Additive with defaults, so every existing row stays confirmed with no proof, and the old code keeps working on the new database (rollback-safe).
ALTER TABLE "time_entries" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'confirmed';
ALTER TABLE "time_entries" ADD COLUMN "proof" TEXT;
ALTER TABLE "api_tokens" ADD COLUMN "drafts_only" INTEGER NOT NULL DEFAULT 0;
