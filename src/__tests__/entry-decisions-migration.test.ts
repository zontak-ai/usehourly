import { describe, expect, it } from "vitest";

import { migratedDb } from "./helpers/fake-d1";
import { readFileSync } from "node:fs";
import path from "node:path";

type Column = { name: string; type: string; notnull: number; dflt_value: unknown };
type Database = ReturnType<typeof migratedDb>;

const MIGRATION_0050 = path.join(process.cwd(), "migrations", "0050_entry_decisions.sql");

const columnsOf = (db: Database) => db.prepare("PRAGMA table_info(entry_decisions)").all() as Column[];
const tableNames = (db: Database) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);

const seedAccountAndEntry = (db: Database) =>
  db.exec(`INSERT INTO auth_users (id, email, password_hash) VALUES ('u1', 'jo@example.com', 'x');
    INSERT INTO clients (id, user_id, name) VALUES ('c1', 'u1', 'Acme');
    INSERT INTO projects (id, user_id, client_id, name) VALUES ('p1', 'u1', 'c1', 'Site');
    INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
      VALUES ('e1', 'u1', 'p1', '2026-12-01', 60, '', 0, 0);`);

describe("migration 0050: entry_decisions", () => {
  it("adds the table and its index and leaves existing rows alone", () => {
    const db = migratedDb({ before: "0050" });
    expect(tableNames(db)).not.toContain("entry_decisions");
    seedAccountAndEntry(db);

    db.exec(readFileSync(MIGRATION_0050, "utf8"));

    expect(columnsOf(db).map((c) => [c.name, c.type, c.notnull])).toEqual([
      ["id", "TEXT", 1],
      ["user_id", "TEXT", 1],
      ["entry_id", "TEXT", 1],
      ["decision", "TEXT", 1],
      ["date", "TEXT", 1],
      ["project_id", "TEXT", 1],
      ["minutes", "INTEGER", 1],
      ["note", "TEXT", 1],
      ["minutes_before", "INTEGER", 0],
      ["note_before", "TEXT", 0],
      ["batch_id", "TEXT", 1],
      ["decided_at", "DATETIME", 1],
    ]);
    expect(db.prepare("PRAGMA index_list(entry_decisions)").all()).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "entry_decisions_user_id_decided_at_idx" })]),
    );
    expect(db.prepare("SELECT id, minutes FROM time_entries").all()).toEqual([{ id: "e1", minutes: 60 }]);
  });

  it("keeps a decision for an entry that no longer exists, and deleting the account removes its decisions", () => {
    const db = migratedDb();
    db.exec("PRAGMA foreign_keys = ON");
    seedAccountAndEntry(db);
    db.exec(`INSERT INTO entry_decisions (id, user_id, entry_id, decision, date, project_id, minutes, note, batch_id)
      VALUES ('k1', 'u1', 'gone', 'rejected', '2026-12-01', 'p1', 60, 'n', 'b1');`);
    expect(db.prepare("SELECT entry_id, decided_at IS NOT NULL AS dated FROM entry_decisions").get()).toEqual({
      entry_id: "gone",
      dated: 1,
    });

    db.exec("DELETE FROM time_entries; DELETE FROM projects; DELETE FROM clients; DELETE FROM auth_users;");

    expect(db.prepare("SELECT COUNT(*) AS n FROM entry_decisions").get()).toEqual({ n: 0 });
  });
});
