-- Undo after a delete inserts the deleted row again, a draft with its drafted_* columns (the draft as the assistant
-- first logged it). The trigger of 0051 overwrites them on every draft insert, so a draft edited before the delete would
-- come back as if first logged with the edited values. The new trigger fills them only when the insert gives none.
-- The old code never inserts drafted_date, so it works unchanged. The new trigger is made before the old one is dropped,
-- so no draft insert in between goes without.
CREATE TRIGGER IF NOT EXISTS "time_entries_draft_first_logged" AFTER INSERT ON "time_entries"
WHEN NEW."state" = 'draft' AND NEW."drafted_date" IS NULL
BEGIN
  UPDATE "time_entries" SET
    "drafted_date" = NEW."date",
    "drafted_project_id" = NEW."project_id",
    "drafted_minutes" = iif(NEW."started_at" IS NULL, NEW."minutes", NULL),
    "drafted_note" = NEW."note"
  WHERE "id" = NEW."id";
END;

DROP TRIGGER IF EXISTS "time_entries_draft_logged";
