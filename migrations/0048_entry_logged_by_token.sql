-- Which access token logged an entry: null = in the app or not known; otherwise the token's id (a copy, no foreign key, so it survives the token being deleted).
-- Additive and nullable with no default, so the old code keeps working on the new database (rollback-safe).
ALTER TABLE "time_entries" ADD COLUMN "logged_by_token_id" TEXT;
