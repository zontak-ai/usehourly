import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp, rpcOverHttp } from "./helpers/mcp-http-call";

/**
 * The read-only MCP tool list_corrections, over the real MCP endpoint with a bearer token: the drafts the person
 * rejected or that were approved with other values than first logged, with the person's reason. An agent logs, the
 * person decides, and the agent reads what happened. Only the clock is faked (no timers).
 */

const NOW = new Date("2026-12-21T12:00:00.000Z");
const MS_PER_DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * MS_PER_DAY);
const DAY = "2026-12-20";

type Correction = Record<string, unknown>;

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c1', 'App', 10000, 1);
    INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  /** An agent of the account, as it calls tools with its own token. */
  const agent = async (access: "read" | "write" = "write", user = "u1") => {
    const { token } = await w.callerFor(user).account.createApiToken({ name: "Claude", access, expires: "never" });
    const call = (tool: string, args: Record<string, unknown> = {}) =>
      callToolOverHttp(w.prisma, token, { tool, args });
    const succeed = async (tool: string, args: Record<string, unknown> = {}) => {
      const reply = await call(tool, args);
      expect(reply.isError, reply.content[0].text.slice(0, 200)).toBe(false);
      return reply.structuredContent;
    };
    return {
      call,
      succeed,
      /** Logs a draft with log_time and returns its id. */
      log: async (minutes: number, note: string, project = "Acme / Website") => {
        await succeed("log_time", { project, date: DAY, minutes, note });
        const { drafts } = await w.callerFor(user).entry.drafts();
        const logged = drafts.find((d) => d.note === note);
        if (!logged) throw new Error(`"${note}" is not a draft`);
        return logged.id;
      },
      corrections: async (args: Record<string, unknown> = {}) => {
        const answer = await succeed("list_corrections", args);
        expect(OUTPUT_SCHEMAS.list_corrections.safeParse(answer).success).toBe(true);
        return answer.corrections as Correction[];
      },
      describe: async () => {
        const [listed, hello, prompt] = await Promise.all([
          rpcOverHttp<{ tools: { name: string; description: string; outputSchema: unknown }[] }>(w.prisma, token, {
            method: "tools/list",
          }),
          rpcOverHttp<{ instructions: string }>(w.prisma, token, {
            method: "initialize",
            params: { protocolVersion: "2025-06-18", capabilities: {} },
          }),
          rpcOverHttp<{ messages: { content: { text: string } }[] }>(w.prisma, token, {
            method: "prompts/get",
            params: { name: "keep_my_timesheet", arguments: { date: DAY } },
          }),
        ]);
        const tool = listed.result.tools.find((t) => t.name === "list_corrections");
        return { tool, instructions: hello.result.instructions, prompt: prompt.result.messages[0].content.text };
      },
    };
  };
  const reject = async (id: string, reason?: string) =>
    w.c.entry.rejectDraft({ ...(await w.versionShown(id)), reason });
  const change = async (id: string, minutes: number, reason?: string) =>
    w.c.entry.editAndApprove({ ...(await w.versionShown(id)), minutes, reason });
  const approve = async (id: string) => w.c.entry.approveDraft(await w.versionShown(id));
  return { ...w, agent, reject, change, approve };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an agent reads the person's corrections", () => {
  it("a draft changed with a reason is listed with its values before and after", async () => {
    const w = world();
    const agent = await w.agent();
    const id = await agent.log(50, "Fixed the login.");
    await w.change(id, 45, "  round to 15 minutes ");

    expect(await agent.corrections()).toEqual([
      {
        entry_id: id,
        date: DAY,
        project: "Acme / Website",
        decision: "changed",
        minutes_before: 50,
        note_before: "Fixed the login.",
        minutes_after: 45,
        note_after: "Fixed the login.",
        reason: "round to 15 minutes",
        decided_at: NOW.toISOString(),
      },
    ]);
  });

  it("a rejected draft is listed as first logged with its reason, although its entry is gone", async () => {
    const w = world();
    const agent = await w.agent();
    const id = await agent.log(50, "Standup");
    const reason = '<img src=x onerror="alert(1)"> not my work';
    await w.reject(id, reason);

    expect(w.db.prepare("SELECT id FROM time_entries WHERE id = ?").get(id)).toBeUndefined();
    expect(await agent.corrections()).toEqual([
      {
        entry_id: id,
        date: DAY,
        project: "Acme / Website",
        decision: "rejected",
        minutes_before: 50,
        note_before: "Standup",
        reason,
        decided_at: NOW.toISOString(),
      },
    ]);
  });

  it("the agent's own later edit shows as changed, and the texts name that cause", async () => {
    const w = world();
    const agent = await w.agent();
    const id = await agent.log(50, "Review");
    await agent.succeed("update_entry", { id, minutes: 45 });
    await w.approve(id);

    expect(await agent.corrections()).toMatchObject([
      { entry_id: id, decision: "changed", minutes_before: 50, minutes_after: 45, reason: null },
    ]);

    const { tool, instructions, prompt } = await agent.describe();
    const schema = tool?.outputSchema as {
      properties: { corrections: { items: { properties: Record<string, { description: string }> } } };
    };
    const { minutes_after, note_after } = schema.properties.corrections.items.properties;
    for (const text of [tool?.description, minutes_after.description, note_after.description]) {
      expect(text).toContain("the agent's own later edits (update_entry, merge_entries)");
    }
    expect(instructions).toContain("Before drafting time, call list_corrections");
    expect(instructions).toContain("(your own later edits count too)");
    expect(prompt).toContain("list_corrections");
    expect(prompt).toContain("a changed row can also hold your own later edits");
  });

  it("approved and reopened rows are never listed", async () => {
    const w = world();
    const agent = await w.agent();
    const id = await agent.log(50, "Review");
    await w.approve(id);
    await agent.succeed("update_entry", { id, minutes: 60 });
    const kinds = w.db.prepare("SELECT decision FROM entry_decisions ORDER BY rowid").all();
    expect(kinds).toEqual([{ decision: "approved" }, { decision: "reopened" }]);

    expect(await agent.corrections()).toEqual([]);
  });

  it("a token of another account gets none of these rows, also with this account's project id", async () => {
    const w = world();
    const mine = await w.agent();
    await w.reject(await mine.log(50, "Private"), "secret reason");
    const theirs = await w.agent("write", "u2");

    expect(await theirs.corrections()).toEqual([]);
    const refused = await theirs.call("list_corrections", { project: "p1" });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused)).not.toMatch(/Private|secret reason/);
    expect(await w.callerFor("u2").entry.corrections({ projectId: "p1" })).toEqual([]);
  });
});

describe("the list can be narrowed", () => {
  /** Rejections 31, 20 and 1 days ago, the last one on the project App. */
  async function withHistory() {
    const w = world();
    const agent = await w.agent();
    for (const [days, note, project] of [
      [31, "oldest", "Acme / Website"],
      [20, "older", "Acme / Website"],
      [1, "newest", "Acme / App"],
    ] as const) {
      vi.setSystemTime(daysAgo(days));
      await w.reject(await agent.log(30, note, project));
    }
    vi.setSystemTime(NOW);
    const reader = await w.agent("read");
    const notes = async (args?: Record<string, unknown>) => (await reader.corrections(args)).map((c) => c.note_before);
    return { ...w, reader, notes };
  }

  it("a read-only token gets the last 30 days, newest first, narrowed by since, project and limit", async () => {
    const { notes } = await withHistory();
    expect(await notes()).toEqual(["newest", "older"]);
    expect(await notes({ since: "2026-11-01" })).toEqual(["newest", "older", "oldest"]);
    expect(await notes({ since: "2026-12-02" })).toEqual(["newest"]);
    expect(await notes({ project: "Acme / Website" })).toEqual(["older"]);
    expect(await notes({ project: "p2" })).toEqual(["newest"]);
    expect(await notes({ limit: 1 })).toEqual(["newest"]);
  });

  it("since is the day of the decision in UTC, from its first moment", async () => {
    const w = world();
    const agent = await w.agent();
    vi.setSystemTime(new Date("2026-12-10T23:59:59.999Z"));
    await w.reject(await agent.log(30, "the day before"));
    vi.setSystemTime(new Date("2026-12-11T00:00:00.000Z"));
    await w.reject(await agent.log(30, "first moment"));
    vi.setSystemTime(NOW);
    expect((await agent.corrections({ since: "2026-12-11" })).map((c) => c.note_before)).toEqual(["first moment"]);
  });

  it.each([{ limit: 0 }, { limit: 201 }, { since: "yesterday" }, { since: "2026-13-40" }, { project: "Nope" }])(
    "answers %o with an error",
    async (args) => {
      const { reader } = await withHistory();
      expect((await reader.call("list_corrections", args)).isError).toBe(true);
    },
  );
});
