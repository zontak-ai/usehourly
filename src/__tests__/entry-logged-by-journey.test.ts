import { describe, expect, it } from "vitest";

import { handleMcpHttp } from "@/server/mcp/http";

import { sqliteWorld } from "./billed-world";

/**
 * An entry remembers whether it was logged in the app (logged_by null) or through a named access token. The real
 * procedures, the real MCP endpoint and the real Prisma client run over a migrated SQLite standing in for D1.
 */

const APP = "https://usehourly.app";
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
  const makeToken = async (userId: string, name: string) => {
    const t = await as(userId).account.createApiToken({ name, access: "write", expires: "never" });
    const call = async (tool: string, args: Record<string, unknown>) => {
      const res = await handleMcpHttp(
        new Request(`${APP}/api/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${t.token}` },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: tool, arguments: args },
          }),
        }),
        prisma,
        APP,
      );
      const body = (await res.json()) as { result: { isError?: boolean; structuredContent: Record<string, unknown> } };
      return body.result;
    };
    return { id: t.id, call };
  };
  return { db, as, stored, loggedBy, makeToken };
}

type Logged = { logged: { id: string; logged_by: string | null } };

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
});
