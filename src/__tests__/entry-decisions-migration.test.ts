import { describe, expect, it } from "vitest";

import { migratedDb } from "./helpers/fake-d1";
import { readFileSync } from "node:fs";
import path from "node:path";

type Column = { name: string; type: string; notnull: number; dflt_value: unknown };
type Database = ReturnType<typeof migratedDb>;

const MIGRATION_0050 = path.join(process.cwd(), "migrations", "0050_entry_decisions.sql");

const MIGRATION_0051 = path.join(process.cwd(), "migrations", "0051_entry_decision_triggers.sql");

const MIGRATION_0052 = path.join(process.cwd(), "migrations", "0052_entry_reopened.sql");

const MIGRATION_0055 = path.join(process.cwd(), "migrations", "0055_decision_reason.sql");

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

describe("migration 0051: the decision triggers", () => {
  /** A database up to 0050 with the confirmed entry e1 and the draft d1, then 0051 applied. */
  const migratedWithDraft = () => {
    const db = migratedDb({ before: "0051" });
    seedAccountAndEntry(db);
    db.exec(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
      VALUES ('d1', 'u1', 'p1', '2026-12-02', 30, 'waiting', 'draft', 0, 0);`);
    const entries = () =>
      db
        .prepare(`SELECT id, user_id, project_id, date, minutes, note, state, started_at, invoice_id, created_at, updated_at
          FROM time_entries ORDER BY id`)
        .all();
    const before = entries();
    db.exec(readFileSync(MIGRATION_0051, "utf8"));
    return { db, before, entries };
  };

  it("leaves existing entries as they were and takes a waiting draft's values as first logged", () => {
    const { db, before, entries } = migratedWithDraft();

    expect(entries()).toEqual(before);
    expect(
      db
        .prepare(
          `SELECT id, drafted_date, drafted_project_id, drafted_minutes, drafted_note, decision
           FROM time_entries ORDER BY id`,
        )
        .all(),
    ).toEqual([
      {
        id: "d1",
        drafted_date: "2026-12-02",
        drafted_project_id: "p1",
        drafted_minutes: 30,
        drafted_note: "waiting",
        decision: null,
      },
      {
        id: "e1",
        drafted_date: null,
        drafted_project_id: null,
        drafted_minutes: null,
        drafted_note: null,
        decision: null,
      },
    ]);
  });

  it("records nothing by itself for the previous code's two statements, so a rollback keeps one row per decision", () => {
    const { db } = migratedWithDraft();

    db.exec(`INSERT INTO entry_decisions (id, user_id, entry_id, decision, date, project_id, minutes, note, batch_id)
        SELECT 'k1', user_id, id, 'approved', date, project_id, minutes, note, 'b1' FROM time_entries WHERE id = 'd1';
      UPDATE time_entries SET state = 'confirmed' WHERE id = 'd1';`);

    expect(db.prepare("SELECT id, entry_id, decision FROM entry_decisions").all()).toEqual([
      { id: "k1", entry_id: "d1", decision: "approved" },
    ]);
  });
});

describe("migration 0052: the reopened record and the merge trigger", () => {
  /** A database up to 0051 with the confirmed e1 and e3, the waiting draft d1 and the approved a1 and a2; then 0052. */
  const migratedWithApproved = () => {
    const db = migratedDb({ before: "0052" });
    seedAccountAndEntry(db);
    db.exec(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at) VALUES
        ('e3', 'u1', 'p1', '2026-12-01', 15, '', 'confirmed', 0, 0),
        ('d1', 'u1', 'p1', '2026-12-02', 30, 'waiting', 'draft', 0, 0),
        ('a1', 'u1', 'p1', '2026-12-03', 40, 'one', 'draft', 0, 0),
        ('a2', 'u1', 'p1', '2026-12-03', 50, 'two', 'draft', 0, 0);
      UPDATE time_entries SET state = 'confirmed', decision = 'approved' WHERE id IN ('a1', 'a2');`);
    const entries = () => db.prepare("SELECT * FROM time_entries ORDER BY id").all();
    const decisions = () => db.prepare("SELECT * FROM entry_decisions ORDER BY entry_id, rowid").all();
    const before = { entries: entries(), decisions: decisions() };
    db.exec(readFileSync(MIGRATION_0052, "utf8"));
    return { db, before, entries, decisions };
  };

  it("leaves existing entries and decisions as they were, with the new columns empty", () => {
    const { before, entries, decisions } = migratedWithApproved();
    expect(before.decisions).toHaveLength(2);
    expect(entries()).toEqual(before.entries);
    expect(decisions()).toEqual(before.decisions.map((d) => ({ ...d, date_before: null, project_id_before: null })));
  });

  it("records nothing and removes nothing extra for the previous code's edits, merges, decisions and deletes", () => {
    const { db } = migratedWithApproved();

    db.exec(`UPDATE time_entries SET minutes = 480, note = 'edited', date = '2026-12-04' WHERE id = 'a1';
      UPDATE time_entries SET minutes = 75 WHERE id = 'e1';
      DELETE FROM time_entries WHERE id = 'e3';
      UPDATE time_entries SET state = 'confirmed', decision = 'approved' WHERE id = 'd1';
      DELETE FROM time_entries WHERE id = 'a2';`);

    expect(db.prepare("SELECT id, state, minutes FROM time_entries ORDER BY id").all()).toEqual([
      { id: "a1", state: "confirmed", minutes: 480 },
      { id: "d1", state: "confirmed", minutes: 30 },
      { id: "e1", state: "confirmed", minutes: 75 },
    ]);
    expect(db.prepare("SELECT entry_id, decision FROM entry_decisions ORDER BY entry_id").all()).toEqual([
      { entry_id: "a1", decision: "approved" },
      { entry_id: "a2", decision: "approved" },
      { entry_id: "d1", decision: "approved" },
    ]);
  });
});

describe("migration 0055: the reason of a decision", () => {
  /** A database before 0055 with the confirmed e1, the approved a1 and three waiting drafts; then 0055. */
  const migratedWithDecision = () => {
    const db = migratedDb({ before: "0055" });
    seedAccountAndEntry(db);
    db.exec(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at) VALUES
        ('a1', 'u1', 'p1', '2026-12-03', 40, 'one', 'draft', 0, 0),
        ('d1', 'u1', 'p1', '2026-12-04', 30, 'two', 'draft', 0, 0),
        ('d2', 'u1', 'p1', '2026-12-04', 20, 'three', 'draft', 0, 0),
        ('d3', 'u1', 'p1', '2026-12-04', 10, 'four', 'draft', 0, 0);
      UPDATE time_entries SET state = 'confirmed', decision = 'approved' WHERE id = 'a1';`);
    const entries = () => db.prepare("SELECT * FROM time_entries ORDER BY id").all();
    const decisions = () => db.prepare("SELECT * FROM entry_decisions ORDER BY entry_id, rowid").all();
    const before = { entries: entries(), decisions: decisions() };
    db.exec(readFileSync(MIGRATION_0055, "utf8"));
    return { db, before, entries, decisions };
  };

  it("leaves existing entries and decisions as they were, with the new columns empty", () => {
    const { before, entries, decisions } = migratedWithDecision();
    expect(before.decisions).toHaveLength(1);
    expect(entries()).toEqual(before.entries.map((e) => ({ ...e, decision_reason: null })));
    expect(decisions()).toEqual(before.decisions.map((d) => ({ ...d, reason: null })));
  });

  it("the previous code's decisions still record exactly one row each, with no reason", () => {
    const { db } = migratedWithDecision();

    db.exec(`UPDATE time_entries SET state = 'confirmed', decision = 'approved' WHERE id = 'd1';
      UPDATE time_entries SET state = 'confirmed', decision = 'changed', minutes = 15 WHERE id = 'd2';
      UPDATE time_entries SET decision = 'rejected' WHERE id = 'd3';
      UPDATE time_entries SET state = 'draft', decision = NULL, minutes = 50 WHERE id = 'a1';`);

    expect(db.prepare("SELECT entry_id, decision, reason FROM entry_decisions ORDER BY rowid").all()).toEqual([
      { entry_id: "a1", decision: "approved", reason: null },
      { entry_id: "d1", decision: "approved", reason: null },
      { entry_id: "d2", decision: "changed", reason: null },
      { entry_id: "d3", decision: "rejected", reason: null },
      { entry_id: "a1", decision: "reopened", reason: null },
    ]);
    expect(db.prepare("SELECT id FROM time_entries ORDER BY id").all()).toEqual([
      { id: "a1" },
      { id: "d1" },
      { id: "d2" },
      { id: "e1" },
    ]);
  });
});
