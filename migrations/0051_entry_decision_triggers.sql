-- The person's decision on a draft and its record become one statement: the code sets "decision" on the entry, and a
-- trigger appends the entry_decisions row inside that same UPDATE. The drafted_* columns keep the draft as the
-- assistant first logged it, so an edit made before the approval still shows as a change.
-- Additive: the columns are nullable, and the old code never sets "decision", so its own INSERT is not recorded twice.
ALTER TABLE "time_entries" ADD COLUMN "drafted_date" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "drafted_project_id" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "drafted_minutes" INTEGER;
ALTER TABLE "time_entries" ADD COLUMN "drafted_note" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "decision" TEXT;

-- Drafts that wait now: their current values are the earliest ones known. A running timer has no final minutes yet.
UPDATE "time_entries" SET
  "drafted_date" = "date",
  "drafted_project_id" = "project_id",
  "drafted_minutes" = iif("started_at" IS NULL, "minutes", NULL),
  "drafted_note" = "note"
WHERE "state" = 'draft';

CREATE TRIGGER IF NOT EXISTS "time_entries_draft_logged" AFTER INSERT ON "time_entries"
WHEN NEW."state" = 'draft'
BEGIN
  UPDATE "time_entries" SET
    "drafted_date" = NEW."date",
    "drafted_project_id" = NEW."project_id",
    "drafted_minutes" = iif(NEW."started_at" IS NULL, NEW."minutes", NULL),
    "drafted_note" = NEW."note"
  WHERE "id" = NEW."id";
END;

-- A draft made by a timer is first logged with the minutes of its first stop.
CREATE TRIGGER IF NOT EXISTS "time_entries_draft_first_stop" AFTER UPDATE ON "time_entries"
WHEN NEW."state" = 'draft' AND NEW."drafted_minutes" IS NULL
  AND OLD."started_at" IS NOT NULL AND NEW."started_at" IS NULL
BEGIN
  UPDATE "time_entries" SET "drafted_minutes" = NEW."minutes" WHERE "id" = NEW."id";
END;

-- Keyed on "decision", not on "state": a normal delete, a cascade and the old code never set it. A rejected row copies
-- the draft as first logged, and its entry is removed here. batch_id has no reader, but 0050 made it NOT NULL.
CREATE TRIGGER IF NOT EXISTS "time_entries_decision_log" AFTER UPDATE ON "time_entries"
WHEN OLD."state" = 'draft' AND OLD."decision" IS NULL AND NEW."decision" IS NOT NULL
BEGIN
  INSERT INTO "entry_decisions"
    ("id", "user_id", "entry_id", "decision", "date", "project_id", "minutes", "note",
     "minutes_before", "note_before", "batch_id", "decided_at")
  VALUES (
    lower(hex(randomblob(16))), NEW."user_id", NEW."id", NEW."decision",
    iif(NEW."decision" = 'rejected', COALESCE(NEW."drafted_date", NEW."date"), NEW."date"),
    iif(NEW."decision" = 'rejected', COALESCE(NEW."drafted_project_id", NEW."project_id"), NEW."project_id"),
    iif(NEW."decision" = 'rejected', COALESCE(NEW."drafted_minutes", NEW."minutes"), NEW."minutes"),
    iif(NEW."decision" = 'rejected', COALESCE(NEW."drafted_note", NEW."note"), NEW."note"),
    iif(NEW."decision" = 'changed', NEW."drafted_minutes", NULL),
    iif(NEW."decision" = 'changed', NEW."drafted_note", NULL),
    lower(hex(randomblob(16))), NEW."updated_at"
  );
  DELETE FROM "time_entries" WHERE "id" = NEW."id" AND NEW."decision" = 'rejected';
END;
