-- An access token's change to an entry the person approved makes it a draft again (issue 1015). The code changes the
-- entry and clears "decision" in one UPDATE; these triggers finish the work inside that same statement.
-- Additive: the columns are nullable, and the old code never sets a confirmed entry back to 'draft' and never writes the
-- state 'merged', so its own writes fire neither trigger.
ALTER TABLE "entry_decisions" ADD COLUMN "date_before" TEXT;
ALTER TABLE "entry_decisions" ADD COLUMN "project_id_before" TEXT;

-- Records what was approved (*_before) and what the token made of it. The entry is then a draft as if first logged with
-- the token's values; a running timer has no final minutes yet (see 0051).
CREATE TRIGGER IF NOT EXISTS "time_entries_draft_reopened" AFTER UPDATE ON "time_entries"
WHEN OLD."state" = 'confirmed' AND OLD."decision" IS NOT NULL AND NEW."state" = 'draft' AND NEW."decision" IS NULL
BEGIN
  INSERT INTO "entry_decisions"
    ("id", "user_id", "entry_id", "decision", "date", "project_id", "minutes", "note",
     "date_before", "project_id_before", "minutes_before", "note_before", "batch_id", "decided_at")
  VALUES (
    lower(hex(randomblob(16))), NEW."user_id", NEW."id", 'reopened',
    NEW."date", NEW."project_id", NEW."minutes", NEW."note",
    OLD."date", OLD."project_id", OLD."minutes", OLD."note",
    lower(hex(randomblob(16))), NEW."updated_at"
  );
  UPDATE "time_entries" SET
    "drafted_date" = NEW."date",
    "drafted_project_id" = NEW."project_id",
    "drafted_minutes" = iif(NEW."started_at" IS NULL, NEW."minutes", NULL),
    "drafted_note" = NEW."note"
  WHERE "id" = NEW."id";
END;

-- A token's merge gives the entries it folds away the state 'merged' in the UPDATE that adds their minutes to the kept
-- one. They are removed here, so no row stays in this state and no time is in two entries at any moment.
CREATE TRIGGER IF NOT EXISTS "time_entries_merged_away" AFTER UPDATE ON "time_entries"
WHEN NEW."state" = 'merged'
BEGIN
  DELETE FROM "time_entries" WHERE "id" = NEW."id";
END;
