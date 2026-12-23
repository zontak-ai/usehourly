-- One short question an assistant asks the person instead of guessing, with up to three ready answers.
-- Open: closed_at is null. Answered: closed with an answer. Skipped: closed with answer null.
-- asked_by is a copy of the access token's name; answers is a JSON array of labels; date is an optional YYYY-MM-DD.
-- A new table only (additive): old code never reads it, so a rollback of the code needs no change here.
CREATE TABLE IF NOT EXISTS "agent_questions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "asked_by" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "answers" TEXT NOT NULL,
  "date" TEXT,
  "answer" TEXT,
  "created_at" DATETIME NOT NULL,
  "closed_at" DATETIME,
  CONSTRAINT "agent_questions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "agent_questions_user_id_closed_at_idx" ON "agent_questions" ("user_id", "closed_at");
