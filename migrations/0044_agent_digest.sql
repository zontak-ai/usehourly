-- The evening email of AI-logged time: a per-account switch (on by default), the local day it was last claimed,
-- and the end of the last window it covered. Additive and defaulted/nullable, so the old code keeps working (rollback-safe).
ALTER TABLE "auth_users" ADD COLUMN "agent_digest" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "auth_users" ADD COLUMN "agent_digest_day" TEXT;
ALTER TABLE "auth_users" ADD COLUMN "agent_digest_sent_at" DATETIME;
