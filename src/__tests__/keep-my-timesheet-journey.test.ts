import { describe, expect, it } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp, rpcOverHttp } from "./helpers/mcp-http-call";

/**
 * The daily routine every agent can fetch, the MCP prompt keep_my_timesheet (issue 880): an agent gets it from the real
 * MCP endpoint and follows it. The real procedures and Prisma client run over a migrated SQLite standing in for D1.
 */

const DAY = "2026-10-20";
const NAME = "keep_my_timesheet";

async function world({ draftsOnly = true, access = "write" as "read" | "write" } = {}) {
  const w = sqliteWorld();
  const { id, token } = await w.c.account.createApiToken({ name: "Flow", access, expires: "never" });
  if (!draftsOnly) await w.c.account.setDraftsOnly({ id, draftsOnly });
  const rpc = <Result>(method: string, params?: Record<string, unknown>) =>
    rpcOverHttp<Result>(w.prisma, token, { method, params });
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const reply = await callToolOverHttp(w.prisma, token, { tool, args });
    expect(reply.isError, reply.content[0].text).toBe(false);
    return reply.structuredContent;
  };
  const promptText = async () => {
    const { result } = await rpc<{ messages: { content: { text: string } }[] }>("prompts/get", {
      name: NAME,
      arguments: { date: DAY },
    });
    return result.messages[0].content.text;
  };
  const count = (table: "invoices" | "time_entries") =>
    (w.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { ...w, rpc, call, promptText, count };
}

describe("the prompt keep_my_timesheet", () => {
  it("is offered with one required argument, and is refused without it", async () => {
    const w = await world();
    const { result } = await w.rpc<{ prompts: { name: string; arguments: unknown }[] }>("prompts/list");
    expect(result.prompts.find((p) => p.name === NAME)?.arguments).toEqual([
      { name: "date", description: "Local date, YYYY-MM-DD", required: true },
    ]);

    expect((await w.rpc("prompts/get", { name: NAME })).error?.code).toBe(-32602);
  });

  it("names only tools the server has, and never lets the agent approve, invoice or share by itself", async () => {
    const w = await world();
    const text = await w.promptText();
    const { result } = await w.rpc<{ tools: { name: string }[] }>("tools/list");
    const tools = result.tools.map((t) => t.name);

    const reads = ["whoami", "list_projects", "list_entries", "list_drafts", "list_questions", "list_corrections"];
    for (const tool of [...reads, "log_time"]) {
      expect(text).toContain(tool);
      expect(tools).toContain(tool);
    }
    expect(text).toContain("a changed row can also hold your own later edits");
    expect(text).toContain("call ask_owner, one short question at a time");
    expect(tools).toContain("ask_owner");
    expect(text).toContain("Never approve time: only I do that, in the Inbox.");
    expect(text).toContain("Never make an invoice or share anything without my explicit yes.");
    expect(tools.filter((name) => name.includes("approve"))).toEqual([]);
  });

  it("followed by a drafts-only agent, leaves one draft with its proof, one open question and no invoice", async () => {
    const w = await world();
    const before = { invoices: w.count("invoices"), entries: w.count("time_entries") };
    expect(await w.promptText()).toContain("If whoami says drafts_only is true, save without a preview");

    const me = await w.call("whoami");
    expect(me).toMatchObject({ token_access: "write", drafts_only: true });
    expect(OUTPUT_SCHEMAS.whoami.safeParse(me).success).toBe(true);
    expect((await w.call("list_entries", { from: DAY, to: DAY })).entries).toEqual([]);
    const proof = ["PR 12 merged", "CI green"];
    const work = {
      project: "Acme / Website",
      date: DAY,
      minutes: 90,
      note: "Fixed the login.",
      proof,
      key: `${DAY} login`,
    };
    await w.call("log_time", work);
    await w.call("log_time", work); // a retry with the same key adds nothing
    await w.call("ask_owner", {
      question: "Which project for 16:00 to 17:10?",
      answers: ["Website", "App"],
      date: DAY,
    });

    const { drafts } = await w.c.entry.drafts();
    expect(drafts).toMatchObject([{ date: DAY, minutes: 90, note: "Fixed the login.", proof }]);
    expect((await w.row(drafts[0].id)).state).toBe("draft");
    expect((await w.c.question.list()).open).toMatchObject([{ asked_by: "Flow", date: DAY }]);
    expect(w.count("time_entries")).toBe(before.entries + 1);
    expect(w.count("invoices")).toBe(before.invoices);
  });

  it("an agent whose time counts at once is told to preview and ask first", async () => {
    const w = await world({ draftsOnly: false });
    expect(await w.call("whoami")).toMatchObject({ token_access: "write", drafts_only: false });
    expect(await w.promptText()).toContain(
      "If it is false, the time counts at once: call log_time with preview: true, show me the entry and ask, and save only after I say yes.",
    );
  });

  it("an agent that may only read is told to say so and stop", async () => {
    const w = await world({ access: "read" });
    expect(await w.call("whoami")).toMatchObject({ token_access: "read" });
    expect(await w.promptText()).toContain(
      'If token_access is "read", tell me you cannot draft with this token, and stop.',
    );
  });
});
