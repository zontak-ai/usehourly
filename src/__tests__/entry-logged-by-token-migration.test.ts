import { describe, expect, it } from "vitest";

import { migratedDb } from "./helpers/fake-d1";
import { readFileSync } from "node:fs";
import path from "node:path";

type Column = { name: string; type: string; notnull: number; dflt_value: unknown };
type ForeignKey = { from: string; table: string };

const MIGRATION_0048 = path.join(process.cwd(), "migrations", "0048_entry_logged_by_token.sql");

const columnsOf = (db: ReturnType<typeof migratedDb>) =>
  db.prepare("PRAGMA table_info(time_entries)").all() as Column[];

describe("migration 0048: time_entries.logged_by_token_id", () => {
  it("adds a nullable column with no default and no foreign key; an entry logged before it keeps its name and holds null", () => {
    const db = migratedDb({ before: "0048" });
    expect(columnsOf(db).map((c) => c.name)).not.toContain("logged_by_token_id");
    db.exec(`INSERT INTO auth_users (id, email, password_hash) VALUES ('u1', 'jo@example.com', 'x');
      INSERT INTO clients (id, user_id, name) VALUES ('c1', 'u1', 'Acme');
      INSERT INTO projects (id, user_id, client_id, name) VALUES ('p1', 'u1', 'c1', 'Site');
      INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, logged_by, created_at, updated_at)
        VALUES ('e1', 'u1', 'p1', '2026-12-01', 60, '', 'Claude', 0, 0);`);

    db.exec(readFileSync(MIGRATION_0048, "utf8"));

    expect(columnsOf(db).find((c) => c.name === "logged_by_token_id")).toMatchObject({
      type: "TEXT",
      notnull: 0,
      dflt_value: null,
    });
    const entry = db.prepare("SELECT logged_by, logged_by_token_id FROM time_entries WHERE id = 'e1'").get() as {
      logged_by: string;
      logged_by_token_id: string | null;
    };
    expect(entry.logged_by).toBe("Claude");
    expect(entry.logged_by_token_id).toBeNull();
    const foreignKeys = db.prepare("PRAGMA foreign_key_list(time_entries)").all() as ForeignKey[];
    expect(foreignKeys.filter((k) => k.from === "logged_by_token_id")).toEqual([]);
    expect(foreignKeys.map((k) => k.from)).toContain("project_id");
  });

  it("every journey's fully migrated database has the column", () => {
    expect(columnsOf(migratedDb()).map((c) => c.name)).toContain("logged_by_token_id");
  });
});
