import { describe, expect, it } from "vitest";

import { feature } from "@/lib/features";

import { migratedDb } from "./helpers/fake-d1";
import { readFileSync } from "node:fs";
import path from "node:path";

type Column = { name: string; type: string; notnull: number; dflt_value: unknown };
type Database = ReturnType<typeof migratedDb>;

const MIGRATION_0049 = path.join(process.cwd(), "migrations", "0049_entry_drafts.sql");

const columnsOf = (db: Database, table: string) => db.prepare(`PRAGMA table_info(${table})`).all() as Column[];
const columnOf = (db: Database, table: string, name: string) => columnsOf(db, table).find((c) => c.name === name);

const seedEntryAndToken = (db: Database) =>
  db.exec(`INSERT INTO auth_users (id, email, password_hash) VALUES ('u1', 'jo@example.com', 'x');
    INSERT INTO clients (id, user_id, name) VALUES ('c1', 'u1', 'Acme');
    INSERT INTO projects (id, user_id, client_id, name) VALUES ('p1', 'u1', 'c1', 'Site');
    INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
      VALUES ('e1', 'u1', 'p1', '2026-12-01', 60, '', 0, 0);
    INSERT INTO api_tokens (id, user_id, name, token_hash, prefix) VALUES ('t1', 'u1', 'Claude', 'hash-1', 'uh_1');`);

describe("migration 0049: entry state and proof, token drafts_only", () => {
  it("adds the three columns; existing rows stay confirmed with no proof and tokens stay off drafts-only", () => {
    const db = migratedDb({ before: "0049" });
    expect(columnsOf(db, "time_entries").map((c) => c.name)).not.toContain("state");
    expect(columnsOf(db, "time_entries").map((c) => c.name)).not.toContain("proof");
    expect(columnsOf(db, "api_tokens").map((c) => c.name)).not.toContain("drafts_only");
    seedEntryAndToken(db);

    db.exec(readFileSync(MIGRATION_0049, "utf8"));

    expect(columnOf(db, "time_entries", "state")).toMatchObject({
      type: "TEXT",
      notnull: 1,
      dflt_value: "'confirmed'",
    });
    expect(columnOf(db, "time_entries", "proof")).toMatchObject({ type: "TEXT", notnull: 0, dflt_value: null });
    expect(columnOf(db, "api_tokens", "drafts_only")).toMatchObject({ type: "INTEGER", notnull: 1, dflt_value: "0" });
    expect(db.prepare("SELECT state, proof FROM time_entries WHERE id = 'e1'").get()).toEqual({
      state: "confirmed",
      proof: null,
    });
    expect(db.prepare("SELECT drafts_only FROM api_tokens WHERE id = 't1'").get()).toEqual({ drafts_only: 0 });
  });

  it("rows inserted after it without naming the new columns get the defaults", () => {
    const db = migratedDb({ before: "0049" });
    db.exec(readFileSync(MIGRATION_0049, "utf8"));
    seedEntryAndToken(db);

    expect(db.prepare("SELECT state, proof FROM time_entries WHERE id = 'e1'").get()).toEqual({
      state: "confirmed",
      proof: null,
    });
    expect(db.prepare("SELECT drafts_only FROM api_tokens WHERE id = 't1'").get()).toEqual({ drafts_only: 0 });
  });

  it("every journey's fully migrated database has the three columns", () => {
    const db = migratedDb();
    expect(columnsOf(db, "time_entries").map((c) => c.name)).toEqual(expect.arrayContaining(["state", "proof"]));
    expect(columnsOf(db, "api_tokens").map((c) => c.name)).toContain("drafts_only");
  });

  it("the agentInbox switch is off", () => {
    expect(feature("agentInbox")).toBe(false);
  });
});
