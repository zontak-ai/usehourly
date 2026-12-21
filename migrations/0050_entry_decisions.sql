-- The person's decisions on an assistant's drafts (approved, changed, rejected), appended one row per decision so the
-- assistant can read what happened to its recent drafts. A rejected draft's entry row is deleted, so each row keeps its
-- own copy of the date, project, minutes and note, and entry_id and project_id carry no foreign key.
-- batch_id names the decision call that wrote the row: that call confirms or deletes exactly the drafts it recorded.
-- A new table only (additive): old code never reads it, so a rollback of the code needs no change here.
CREATE TABLE IF NOT EXISTS "entry_decisions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "entry_id" TEXT NOT NULL,
  "decision" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "minutes" INTEGER NOT NULL,
  "note" TEXT NOT NULL,
  "minutes_before" INTEGER,
  "note_before" TEXT,
  "batch_id" TEXT NOT NULL,
  "decided_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "entry_decisions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "entry_decisions_user_id_decided_at_idx" ON "entry_decisions" ("user_id", "decided_at");
