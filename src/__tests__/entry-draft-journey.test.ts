import { describe, expect, it, vi } from "vitest";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["multiDay"]));

/**
 * An assistant's time from a drafts-only token waits for the person: every new entry it makes is
 * saved as a draft, with the proof lines it sent. Time typed in the app stays confirmed. The real procedures, the real
 * MCP endpoint and the real Prisma client run over a migrated SQLite standing in for D1.
 */

const DAY = "2026-10-09";
const PROOF = ["Fixed the login bug", "PR 12 merged"];

type Stored = { state: string; proof: string | null };
type Shaped = { id: string; state: string; proof: string[] };

function world() {
  const { db, prisma, callerFor: as } = sqliteWorld();
  const stored = (id: string) => db.prepare("SELECT state, proof FROM time_entries WHERE id = ?").get(id) as Stored;
  const storedOn = (date: string) =>
    db
      .prepare("SELECT state, proof FROM time_entries WHERE user_id = 'u1' AND date = ? ORDER BY id")
      .all(date) as Stored[];
  const count = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM time_entries WHERE user_id = 'u1'").get() as { n: number }).n;
  const makeToken = async () => {
    const t = await as("u1").account.createApiToken({ name: "Claude", access: "write", expires: "never" });
    const call = (tool: string, args: Record<string, unknown>) => callToolOverHttp(prisma, t.token, { tool, args });
    return { id: t.id, call };
  };
  return { as, stored, storedOn, count, makeToken };
}

const logTwoHours = { project: "p1", date: DAY, minutes: 120 };

describe("time from a drafts-only token", () => {
  it("is saved as a draft with the proof lines, and the reply shows both", async () => {
    const w = world();
    const claude = await w.makeToken();
    const reply = await claude.call("log_time", { ...logTwoHours, proof: PROOF });
    const { logged } = reply.structuredContent as { logged: Shaped };

    expect(logged.state).toBe("draft");
    expect(logged.proof).toEqual(["Fixed the login bug", "PR 12 merged"]);
    expect(w.stored(logged.id)).toEqual({ state: "draft", proof: "Fixed the login bug\nPR 12 merged" });
  });

  it("is confirmed with no proof once the token is switched off drafts-only", async () => {
    const w = world();
    const claude = await w.makeToken();
    await w.as("u1").account.setDraftsOnly({ id: claude.id, draftsOnly: false });
    const { logged } = (await claude.call("log_time", logTwoHours)).structuredContent as { logged: Shaped };

    expect(logged.state).toBe("confirmed");
    expect(logged.proof).toEqual([]);
    expect(w.stored(logged.id)).toEqual({ state: "confirmed", proof: null });
  });

  it("is confirmed and keeps its proof lines once the token is switched off drafts-only", async () => {
    const w = world();
    const claude = await w.makeToken();
    await w.as("u1").account.setDraftsOnly({ id: claude.id, draftsOnly: false });
    const reply = await claude.call("log_time", { ...logTwoHours, proof: PROOF });
    const { logged } = reply.structuredContent as { logged: Shaped };

    expect(logged).toMatchObject({ state: "confirmed", proof: PROOF });
    expect(w.stored(logged.id)).toEqual({ state: "confirmed", proof: "Fixed the login bug\nPR 12 merged" });
  });

  it("makes drafts from several days, the timer and day totals", async () => {
    const w = world();
    const claude = await w.makeToken();
    await claude.call("log_time_on_days", {
      project: "p1",
      dates: ["2026-10-12", "2026-10-13"],
      minutes: 60,
      proof: ["standup notes"],
    });
    expect([...w.storedOn("2026-10-12"), ...w.storedOn("2026-10-13")]).toEqual([
      { state: "draft", proof: "standup notes" },
      { state: "draft", proof: "standup notes" },
    ]);

    const started = (await claude.call("start_timer", { project: "p1", date: "2026-10-14" })).structuredContent as {
      started: Shaped;
    };
    const { stopped } = (await claude.call("stop_timer", {})).structuredContent as { stopped: Shaped };
    expect(stopped.id).toBe(started.started.id);
    expect(stopped.state).toBe("draft");
    expect(w.stored(stopped.id)).toEqual({ state: "draft", proof: null });

    await claude.call("set_day_totals", { project: "p1", cells: [{ date: "2026-10-15", minutes: 90 }] });
    expect(w.storedOn("2026-10-15")).toEqual([{ state: "draft", proof: null }]);
  });

  it("keeps time typed in the app confirmed, and list_entries shows each entry's state and proof", async () => {
    const w = world();
    const claude = await w.makeToken();
    const app = await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });
    expect(w.stored(app.id)).toEqual({ state: "confirmed", proof: null });

    const { logged } = (await claude.call("log_time", { ...logTwoHours, proof: PROOF })).structuredContent as {
      logged: Shaped;
    };
    const listed = (await claude.call("list_entries", { from: DAY, to: DAY })).structuredContent as {
      entries: Shaped[];
    };
    const pick = (id: string) => listed.entries.find((e) => e.id === id);
    expect(pick(logged.id)).toMatchObject({ state: "draft", proof: PROOF });
    expect(pick(app.id)).toMatchObject({ state: "confirmed", proof: [] });
  });

  it("refuses bad proof without writing, and a preview with proof writes nothing", async () => {
    const w = world();
    const claude = await w.makeToken();
    const before = w.count();
    const bad = [["1", "2", "3", "4", "5", "6"], ["x".repeat(201)], ["two\nlines"]];
    for (const proof of bad) {
      const reply = await claude.call("log_time", { ...logTwoHours, proof });
      expect(reply.isError, JSON.stringify(proof)).toBe(true);
    }
    expect(w.count()).toBe(before);

    const preview = await claude.call("log_time", { ...logTwoHours, proof: PROOF, preview: true });
    expect(preview.isError).toBeFalsy();
    expect(w.count()).toBe(before);
  });
});
