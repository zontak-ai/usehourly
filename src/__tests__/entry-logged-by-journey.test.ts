import { describe, expect, it, vi } from "vitest";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["multiDay"]));

/**
 * An entry remembers whether it was logged in the app (logged_by null) or through a named access token. The real
 * procedures, the real MCP endpoint and the real Prisma client run over a migrated SQLite standing in for D1.
 */

const DAY = "2026-10-09";

function world() {
  const { db, prisma, callerFor: as } = sqliteWorld();
  const stored = (id: string) =>
    (db.prepare("SELECT logged_by FROM time_entries WHERE id = ?").get(id) as { logged_by: string | null }).logged_by;
  // The billed entry e2 of sqliteWorld is not part of these journeys.
  const loggedBy = (userId: string) =>
    (
      db
        .prepare("SELECT logged_by FROM time_entries WHERE user_id = ? AND id != 'e2' ORDER BY date, id")
        .all(userId) as { logged_by: string | null }[]
    ).map((r) => r.logged_by);
  type Origin = { logged_by: string | null; logged_by_token_id: string | null };
  const origin = (id: string) =>
    db.prepare("SELECT logged_by, logged_by_token_id FROM time_entries WHERE id = ?").get(id) as Origin;
  const tokenIds = (userId: string) =>
    (
      db
        .prepare("SELECT logged_by_token_id FROM time_entries WHERE user_id = ? AND id != 'e2' ORDER BY date, id")
        .all(userId) as Pick<Origin, "logged_by_token_id">[]
    ).map((r) => r.logged_by_token_id);
  const makeToken = async (userId: string, name: string) => {
    const t = await as(userId).account.createApiToken({ name, access: "write", expires: "never" });
    const call = (tool: string, args: Record<string, unknown>) => callToolOverHttp(prisma, t.token, { tool, args });
    return { id: t.id, call };
  };
  return { db, as, stored, loggedBy, origin, tokenIds, makeToken };
}

type Logged = { logged: { id: string; logged_by: string | null } };
type Origin = ReturnType<ReturnType<typeof world>["origin"]>;
type Token = Awaited<ReturnType<ReturnType<typeof world>["makeToken"]>>;

/** Who wrote each of the account's entries on DAY, as entry.list (the app) and list_entries (MCP) show it. */
async function listedOrigins(w: ReturnType<typeof world>, reader: Token) {
  const pick = (rows: (Origin & { id: string })[]) =>
    new Map(rows.map((e) => [e.id, { logged_by: e.logged_by, logged_by_token_id: e.logged_by_token_id }]));
  const app = await w.as("u1").entry.list({ from: DAY, to: DAY });
  const mcp = (await reader.call("list_entries", { from: DAY, to: DAY })).structuredContent as {
    entries: (Origin & { id: string })[];
  };
  return { app: pick(app), mcp: pick(mcp.entries) };
}

const NOBODY = { logged_by: null, logged_by_token_id: null };

describe("who logged an entry", () => {
  it("stores null for the app and the token's name for an assistant, and shows both in the list", async () => {
    const w = world();
    const claude = await w.makeToken("u1", "Claude");
    const app = await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });
    const agent = (await claude.call("log_time", { project: "p1", date: DAY, minutes: 30 }))
      .structuredContent as Logged;

    expect(w.stored(app.id)).toBeNull();
    expect(w.stored(agent.logged.id)).toBe("Claude");
    expect(agent.logged.logged_by).toBe("Claude");

    const list = await w.as("u1").entry.list({ from: DAY, to: DAY });
    expect(list.find((e) => e.id === app.id)?.logged_by).toBeNull();
    expect(list.find((e) => e.id === agent.logged.id)?.logged_by).toBe("Claude");
  });

  it("marks every kind of new entry an assistant makes, and never changes an edited one", async () => {
    const w = world();
    const claude = await w.makeToken("u1", "Claude");
    const app = await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });

    await claude.call("start_timer", { project: "p1", date: "2026-10-10" });
    const stopped = (await claude.call("stop_timer", {})).structuredContent as { stopped: { logged_by: string } };
    expect(stopped.stopped.logged_by).toBe("Claude");
    await claude.call("log_time_on_days", { project: "p1", dates: ["2026-10-12", "2026-10-13"], minutes: 15 });
    await claude.call("set_day_totals", { project: "p1", cells: [{ date: "2026-10-14", minutes: 45 }] });
    expect(w.loggedBy("u1")).toEqual([null, "Claude", "Claude", "Claude", "Claude"]);

    const edit = await claude.call("update_entry", { id: app.id, minutes: 75 });
    expect(edit.isError).toBeFalsy();
    expect(w.stored(app.id)).toBeNull();
  });

  it("keeps the name after the token is deleted", async () => {
    const w = world();
    const claude = await w.makeToken("u1", "Claude");
    const agent = (await claude.call("log_time", { project: "p1", date: DAY, minutes: 30 }))
      .structuredContent as Logged;
    await w.as("u1").account.deleteApiToken({ id: claude.id });
    expect(w.stored(agent.logged.id)).toBe("Claude");
    const list = await w.as("u1").entry.list({ from: DAY, to: DAY });
    expect(list[0].logged_by).toBe("Claude");
  });

  it("keeps another account's token out of the entries", async () => {
    const w = world();
    w.db.exec(
      `INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u2', 'Other Co');
       INSERT INTO projects (id, user_id, client_id, name) VALUES ('p2', 'u2', 'c2', 'Blog');`,
    );
    const claude = await w.makeToken("u1", "Claude");
    const other = await w.makeToken("u2", "Other");
    const mine = (await claude.call("log_time", { project: "p1", date: DAY, minutes: 30 })).structuredContent as Logged;
    await other.call("log_time", { project: "p2", date: DAY, minutes: 20 });

    const refused = await other.call("update_entry", { id: mine.logged.id, minutes: 99 });
    expect(refused.isError).toBe(true);
    expect(w.db.prepare("SELECT minutes FROM time_entries WHERE id = ?").get(mine.logged.id)).toEqual({ minutes: 30 });
    expect(w.loggedBy("u1")).toEqual(["Claude"]);
    const list = await w.as("u1").entry.list({ from: DAY, to: DAY });
    expect(list.map((e) => e.logged_by)).toEqual(["Claude"]);
  });

  it("stores the token id next to its name", async () => {
    const w = world();
    const flow = await w.makeToken("u1", "Flow");
    const agent = (await flow.call("log_time", { project: "p1", date: DAY, minutes: 30 })).structuredContent as Logged;
    expect(w.origin(agent.logged.id)).toEqual({ logged_by: "Flow", logged_by_token_id: flow.id });

    await flow.call("start_timer", { project: "p1", date: "2026-10-10" });
    await flow.call("stop_timer", {});
    await flow.call("log_time_on_days", { project: "p1", dates: ["2026-10-12", "2026-10-13"], minutes: 15 });
    await flow.call("set_day_totals", { project: "p1", cells: [{ date: "2026-10-14", minutes: 45 }] });
    expect(w.tokenIds("u1")).toEqual([flow.id, flow.id, flow.id, flow.id, flow.id]);
  });

  it("app entries store null in both columns", async () => {
    const w = world();
    const app = await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });
    expect(w.origin(app.id)).toEqual({ logged_by: null, logged_by_token_id: null });
  });

  it("editing an agent's entry in the app leaves both columns unchanged", async () => {
    const w = world();
    const flow = await w.makeToken("u1", "Flow");
    const agent = (await flow.call("log_time", { project: "p1", date: DAY, minutes: 30 })).structuredContent as Logged;
    await w.as("u1").entry.update({ id: agent.logged.id, minutes: 75 });
    const row = w.db.prepare("SELECT minutes FROM time_entries WHERE id = ?").get(agent.logged.id);
    expect(row).toEqual({ minutes: 75 });
    expect(w.origin(agent.logged.id)).toEqual({ logged_by: "Flow", logged_by_token_id: flow.id });
  });

  it("list_entries shows the token id on an agent's entry and null on the app's", async () => {
    const w = world();
    const flow = await w.makeToken("u1", "Flow");
    const app = await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });
    const logged = (await flow.call("log_time", { project: "p1", date: DAY, minutes: 30 })).structuredContent as {
      logged: { id: string; logged_by_token_id: string | null };
    };
    expect(logged.logged.logged_by_token_id).toBe(flow.id);

    type Listed = { id: string; logged_by: string | null; logged_by_token_id: string | null };
    const listed = (await flow.call("list_entries", { from: DAY, to: DAY })).structuredContent as { entries: Listed[] };
    const origin = (id: string) => {
      const e = listed.entries.find((x) => x.id === id);
      return { logged_by: e?.logged_by, logged_by_token_id: e?.logged_by_token_id };
    };
    expect(origin(logged.logged.id)).toEqual({ logged_by: "Flow", logged_by_token_id: flow.id });
    expect(origin(app.id)).toEqual({ logged_by: null, logged_by_token_id: null });
  });

  it("keeps the name and token id after the token is revoked", async () => {
    const w = world();
    const flow = await w.makeToken("u1", "Flow");
    const reader = await w.makeToken("u1", "Reader");
    const app = await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });
    const agent = (await flow.call("log_time", { project: "p1", date: DAY, minutes: 30 })).structuredContent as Logged;

    await w.as("u1").account.revokeApiToken({ id: flow.id });
    const token = w.db.prepare("SELECT revoked_at FROM api_tokens WHERE id = ?").get(flow.id) as {
      revoked_at: unknown;
    };
    expect(token.revoked_at).not.toBeNull();

    const byFlow = { logged_by: "Flow", logged_by_token_id: flow.id };
    expect(w.origin(agent.logged.id)).toEqual(byFlow);
    const listed = await listedOrigins(w, reader);
    for (const shown of [listed.app, listed.mcp]) {
      expect(shown.get(agent.logged.id)).toEqual(byFlow);
      expect(shown.get(app.id)).toEqual(NOBODY);
    }
  });

  it("an entry from before the writer mark lists with no writer", async () => {
    const w = world();
    w.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
         VALUES ('old1', 'u1', 'p1', '${DAY}', 45, 'old', '2026-10-09T09:00:00.000Z', '2026-10-09T09:00:00.000Z');`,
    );
    expect(w.origin("old1")).toEqual(NOBODY);
    const listed = await listedOrigins(w, await w.makeToken("u1", "Flow"));
    expect(listed.app.get("old1")).toEqual(NOBODY);
    expect(listed.mcp.get("old1")).toEqual(NOBODY);
  });

  it("invoice and totals are the same whoever logged the time", async () => {
    const w = world();
    const flow = await w.makeToken("u1", "Flow");
    await w.as("u1").account.setDraftsOnly({ id: flow.id, draftsOnly: false }); // a draft would not be billed
    await w.as("u1").entry.create({ projectId: "p1", date: DAY, minutes: 60 });
    const agent = (await flow.call("log_time", { project: "p1", date: DAY, minutes: 30 })).structuredContent as Logged;
    const invoiceInput = { clientId: "c1", from: DAY, to: DAY, number: "INV-2026-005", issueDate: "2026-11-02" };
    const figures = async () => ({
      preview: (await w.as("u1").invoice.preview(invoiceInput)).snapshot,
      totals: await w.as("u1").totals.summary({ period: "month", today: "2026-10-15" }),
    });

    const tagged = await figures();
    w.db
      .prepare("UPDATE time_entries SET logged_by = NULL, logged_by_token_id = NULL WHERE id = ?")
      .run(agent.logged.id);
    expect(w.origin(agent.logged.id)).toEqual(NOBODY);
    const untagged = await figures();

    expect(tagged.preview.totalMinutes).toBe(90);
    expect(untagged.preview).toEqual(tagged.preview);
    expect(untagged.totals).toEqual(tagged.totals);
  });
});
