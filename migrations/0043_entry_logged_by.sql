-- Who logged an entry: null = in the app, otherwise the name of the access token that logged it (a copy).
-- Additive and nullable with no default, so the old code keeps working on the new database (rollback-safe).
ALTER TABLE "time_entries" ADD COLUMN "logged_by" TEXT;
