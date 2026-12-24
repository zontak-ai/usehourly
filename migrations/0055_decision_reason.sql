-- Why the person rejected or changed a draft, in their own words (issue 1097). The entry_decisions row is written by a
-- trigger (0051) that sees only the entry, so the decision UPDATE sets the reason on the entry, and this trigger moves
-- it to the new row inside that same statement. 0051 inserts the row before it deletes a rejected entry, so the entry
-- is still there to read.
-- Additive: both columns are nullable, and the old code never sets time_entries.decision_reason, so its own decisions
-- never fire this trigger.
ALTER TABLE "entry_decisions" ADD COLUMN "reason" TEXT;
ALTER TABLE "time_entries" ADD COLUMN "decision_reason" TEXT;

-- The entry's copy is always cleared, also for an approval that takes no reason, so a later decision never inherits it.
CREATE TRIGGER IF NOT EXISTS "entry_decisions_reason" AFTER INSERT ON "entry_decisions"
WHEN (SELECT "decision_reason" FROM "time_entries" WHERE "id" = NEW."entry_id") IS NOT NULL
BEGIN
  UPDATE "entry_decisions"
    SET "reason" = (SELECT "decision_reason" FROM "time_entries" WHERE "id" = NEW."entry_id")
    WHERE "id" = NEW."id" AND NEW."decision" IN ('changed', 'rejected');
  UPDATE "time_entries" SET "decision_reason" = NULL WHERE "id" = NEW."entry_id";
END;
