import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { InboxQuestionCard } from "@/app/(main)/dashboard/inbox/_components/inbox-questions";
import type { InboxQuestion } from "@/lib/inbox";
import { handleMcpHttp } from "@/server/mcp/http";
import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";
import { callerFor as mcpCallerFor } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentInbox"]),
);

/**
 * With agentInbox on, an assistant asks the person one short question through the real MCP endpoint; the person answers
 * or skips it in a browser session; the assistant reads the result. The real procedures and Prisma client run over a
 * migrated SQLite standing in for D1. The page's focus and layout are in e2e/inbox.spec.ts.
 */

const ASK = { question: "Which project for Tue 16:00 to 17:10?", answers: ["Website", "App"], date: "2026-10-20" };
const LIMIT = 5;
const LIMIT_MESSAGE =
  "5 questions already wait for the person, and that is the limit. Ask again after one is answered or skipped.";
const CLOSED = { code: "CONFLICT", message: "This question is already answered or skipped." };

type Listed = {
  open: Record<string, unknown>[];
  closed: Record<string, unknown>[];
};

async function world() {
  const w = sqliteWorld();
  const { token } = await w.c.account.createApiToken({ name: "Flow", access: "write", expires: "never" });
  const call = (tool: string, args: Record<string, unknown> = {}, bearer = token) =>
    callToolOverHttp(w.prisma, bearer, { tool, args });
  /** Asks through MCP and returns the new question's id. */
  const ask = async (args: Record<string, unknown> = ASK) => {
    const reply = await call("ask_owner", args);
    expect(reply.isError, reply.content[0].text).toBe(false);
    expect(OUTPUT_SCHEMAS.ask_owner.safeParse(reply.structuredContent).success).toBe(true);
    return reply.structuredContent.id as string;
  };
  const askMany = async (count: number) => {
    const ids: string[] = [];
    for (let i = 1; i <= count; i++) ids.push(await ask({ question: `Question ${i}?`, answers: ["Yes", "No"] }));
    return ids;
  };
  const listQuestions = async (bearer = token) => {
    const reply = await call("list_questions", {}, bearer);
    expect(OUTPUT_SCHEMAS.list_questions.safeParse(reply.structuredContent).success).toBe(true);
    return reply.structuredContent as Listed;
  };
  const rows = () =>
    w.db.prepare("SELECT id, answer, closed_at IS NULL AS is_open FROM agent_questions ORDER BY rowid").all();
  return { ...w, call, ask, askMany, listQuestions, rows };
}

describe("an assistant asks and the person answers", () => {
  it("shows the question as open to the person, with who asks, and returns the chosen answer to the assistant", async () => {
    const w = await world();
    const id = await w.ask();

    const { open, closed } = await w.c.question.list();
    expect(open).toEqual([{ id, ...ASK, asked_by: "Flow", asked_at: expect.any(Date) }]);
    expect(closed).toEqual([]);

    expect(await w.c.question.answer({ id, answer: "App" })).toEqual({ id });

    expect((await w.c.question.list()).open).toEqual([]);
    expect(await w.listQuestions()).toEqual({
      open: [],
      closed: [
        {
          id,
          ...ASK,
          asked_by: "Flow",
          asked_at: open[0].asked_at.toISOString(),
          status: "answered",
          answer: "App",
          closed_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
        },
      ],
    });
  });

  it("returns a skipped question as skipped with no answer, and a question without a day with date null", async () => {
    const w = await world();
    const id = await w.ask({ question: "Is Friday a day off?", answers: ["Yes"] });

    await w.c.question.skip({ id });

    expect(await w.listQuestions()).toMatchObject({
      open: [],
      closed: [{ id, date: null, status: "skipped", answer: null }],
    });
  });

  it("lists open questions oldest first and closed ones newest first, also to another token of the account", async () => {
    const w = await world();
    const [first, second, third, fourth] = await w.askMany(4);
    const at = (id: string, column: "created_at" | "closed_at", time: string) =>
      w.db.prepare(`UPDATE agent_questions SET ${column} = ? WHERE id = ?`).run(`2026-10-20T${time}.000Z`, id);
    await w.c.question.skip({ id: first });
    await w.c.question.answer({ id: second, answer: "No" });
    at(first, "closed_at", "09:00:00");
    at(second, "closed_at", "10:00:00");
    at(third, "created_at", "08:30:00");
    at(fourth, "created_at", "08:00:00");
    const later = await w.c.account.createApiToken({ name: "Reconnected", access: "read", expires: "never" });

    const listed = await w.listQuestions(later.token);

    expect(listed.open.map((q) => q.id)).toEqual([fourth, third]);
    expect(listed.closed.map((q) => q.id)).toEqual([second, first]);
  });

  it("lists at most the 50 most recently closed questions", async () => {
    const w = await world();
    const insert = w.db.prepare(
      `INSERT INTO agent_questions (id, user_id, asked_by, question, answers, created_at, closed_at)
       VALUES (?, 'u1', 'Flow', 'Old?', '["Yes"]', '2026-10-01T10:00:00.000Z', ?)`,
    );
    for (let i = 0; i <= 50; i++) insert.run(`q${i}`, `2026-10-02T10:${String(i).padStart(2, "0")}:00.000Z`);

    const { closed } = await w.listQuestions();

    expect(closed).toHaveLength(50);
    expect([closed[0].id, closed[49].id]).toEqual(["q50", "q1"]);
  });
});

describe("the limit of open questions", () => {
  it("refuses a sixth open question in plain words, and accepts one after an answer or a skip", async () => {
    const w = await world();
    const [first, second] = await w.askMany(LIMIT);

    const refused = await w.call("ask_owner", ASK);
    expect(refused).toMatchObject({ isError: true, content: [{ text: LIMIT_MESSAGE }] });
    const asToken = mcpCallerFor(w.prisma, "u1", { tokenId: "t1", tokenName: "Flow" });
    await expect(asToken.question.ask(ASK)).rejects.toMatchObject({ code: "BAD_REQUEST", message: LIMIT_MESSAGE });
    expect(w.rows()).toHaveLength(LIMIT);

    await w.c.question.answer({ id: first, answer: "Yes" });
    await w.ask();
    expect((await w.call("ask_owner", ASK)).isError).toBe(true);
    await w.c.question.skip({ id: second });
    await w.ask();
    expect((await w.c.question.list()).open).toHaveLength(LIMIT);
  });

  it("saves exactly one of two questions sent together with one place left", async () => {
    const w = await world();
    await w.askMany(LIMIT - 1);

    const replies = await Promise.all([w.call("ask_owner", ASK), w.call("ask_owner", ASK)]);

    expect(replies.map((r) => r.isError).sort()).toEqual([false, true]);
    expect(w.rows()).toHaveLength(LIMIT);
  });

  it("does not count another account's open questions", async () => {
    const w = await world();
    await w.askMany(LIMIT);
    const other = mcpCallerFor(w.prisma, "u2", { tokenId: "t2", tokenName: "Theirs" });

    await other.question.ask(ASK);

    expect((await other.question.list()).open).toHaveLength(1);
  });
});

describe("who may ask, answer and see a question", () => {
  it("a read-only token cannot ask, and can list", async () => {
    const w = await world();
    const readOnly = await w.c.account.createApiToken({ name: "Reader", access: "read", expires: "never" });

    const refused = await w.call("ask_owner", ASK, readOnly.token);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain("read-only");
    expect(w.rows()).toEqual([]);

    const id = await w.ask();
    expect((await w.listQuestions(readOnly.token)).open.map((q) => q.id)).toEqual([id]);
  });

  it("an access token can neither answer nor skip, and a browser session cannot ask", async () => {
    const w = await world();
    const id = await w.ask();
    const asToken = mcpCallerFor(w.prisma, "u1", { tokenId: "t1", tokenName: "Flow" });
    const personOnly = { code: "FORBIDDEN", message: "Only you can answer or skip a question, in the app." };

    await expect(asToken.question.answer({ id, answer: "App" })).rejects.toMatchObject(personOnly);
    await expect(asToken.question.skip({ id })).rejects.toMatchObject(personOnly);
    await expect(w.c.question.ask(ASK)).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(w.rows()).toEqual([{ id, answer: null, is_open: 1 }]);
  });

  it("another account never sees the question and cannot close it", async () => {
    const w = await world();
    const id = await w.ask();
    const other = w.callerFor("u2");
    const gone = { code: "NOT_FOUND", message: "Question not found." };

    expect(await other.question.list()).toEqual({ open: [], closed: [] });
    await expect(other.question.answer({ id, answer: "App" })).rejects.toMatchObject(gone);
    await expect(other.question.skip({ id })).rejects.toMatchObject(gone);

    expect(w.rows()).toEqual([{ id, answer: null, is_open: 1 }]);
  });
});

describe("closing a question", () => {
  it("refuses an answer that is not one of its labels and leaves it open", async () => {
    const w = await world();
    const id = await w.ask();

    await expect(w.c.question.answer({ id, answer: "Something else" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "Choose one of the question's answers.",
    });

    expect(w.rows()).toEqual([{ id, answer: null, is_open: 1 }]);
  });

  it("keeps the first result when a closed question is answered or skipped again", async () => {
    const w = await world();
    const [answered, skipped] = await w.askMany(2);
    await w.c.question.answer({ id: answered, answer: "Yes" });
    await w.c.question.skip({ id: skipped });

    for (const id of [answered, skipped]) {
      await expect(w.c.question.answer({ id, answer: "No" })).rejects.toMatchObject(CLOSED);
      await expect(w.c.question.skip({ id })).rejects.toMatchObject(CLOSED);
    }

    expect(w.rows()).toEqual([
      { id: answered, answer: "Yes", is_open: 0 },
      { id: skipped, answer: null, is_open: 0 },
    ]);
  });

  it("lets exactly one of an answer and a skip sent together succeed", async () => {
    const w = await world();
    const id = await w.ask();

    const [answer, skip] = await Promise.allSettled([
      w.c.question.answer({ id, answer: "App" }),
      w.c.question.skip({ id }),
    ]);

    const lost = [answer, skip].filter((r) => r.status === "rejected");
    expect(lost).toEqual([{ status: "rejected", reason: expect.objectContaining(CLOSED) }]);
    expect(w.rows()).toEqual([{ id, answer: answer.status === "fulfilled" ? "App" : null, is_open: 0 }]);
  });
});

describe("what ask_owner accepts", () => {
  it("is listed with both tools' schemas, so an assistant can read the limits before it asks", async () => {
    const w = await world();
    const { token } = await w.c.account.createApiToken({ name: "Lister", access: "write", expires: "never" });
    const res = await handleMcpHttp(
      new Request("https://usehourly.app/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      w.prisma,
      "https://usehourly.app",
    );
    const { result } = (await res.json()) as { result: { tools: { name: string }[] } };

    expect(result.tools.find((t) => t.name === "ask_owner")).toMatchObject({
      inputSchema: {
        properties: { question: { maxLength: 200 }, answers: { minItems: 1, maxItems: 3, items: { maxLength: 60 } } },
        required: ["question", "answers"],
      },
      outputSchema: { properties: { id: { type: "string" } } },
    });
    expect(result.tools.find((t) => t.name === "list_questions")).toMatchObject({
      outputSchema: { required: ["open", "closed"] },
    });
  });

  it.each([
    ["an empty question", { question: "   " }],
    ["a question over 200 characters", { question: "x".repeat(201) }],
    ["a line break in the question", { question: "Which project?\nPick one" }],
    ["a Unicode line separator in the question", { question: `Which${String.fromCharCode(0x2028)}project?` }],
    ["no answers", { answers: [] }],
    ["more than three answers", { answers: ["a", "b", "c", "d"] }],
    ["an empty answer", { answers: [" "] }],
    ["an answer over 60 characters", { answers: ["x".repeat(61)] }],
    ["a line break in an answer", { answers: ["Web\nsite"] }],
    ["two equal answers", { answers: ["App", " App "] }],
    ["a date that does not exist", { date: "2026-02-30" }],
  ])("refuses %s and saves nothing", async (_what, change) => {
    const w = await world();
    expect((await w.call("ask_owner", { ...ASK, ...change })).isError).toBe(true);
    expect(w.rows()).toEqual([]);
  });

  it("accepts the longest question and answers, trimmed", async () => {
    const w = await world();
    const answers = ["a", "b", "c"].map((letter) => letter.repeat(60));
    await w.ask({ question: ` ${"q".repeat(200)} `, answers: answers.map((a) => ` ${a} `) });
    expect((await w.c.question.list()).open).toMatchObject([{ question: "q".repeat(200), answers, date: null }]);
  });
});

describe("the question card", () => {
  const draw = (over: Partial<InboxQuestion> = {}, isBusy = false) =>
    renderToStaticMarkup(
      createElement(InboxQuestionCard, {
        question: { id: "q1", ...ASK, asked_by: "Flow", asked_at: "2026-10-20T15:10:00.000Z", ...over },
        isBusy,
        onAnswer: vi.fn(),
        onSkip: vi.fn(),
      }),
    );
  const words = (markup: string) =>
    markup
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  it("shows who asks, the day, the question, one button per answer and Skip", () => {
    const markup = draw();
    expect(words(markup)).toBe("Flow asks Tue, Oct 20 Which project for Tue 16:00 to 17:10? Website App Skip");
    expect(markup.match(/<button/g)).toHaveLength(3);
    expect(markup).not.toContain('disabled=""');
  });

  it("has every button off while an answer is being sent", () => {
    expect(draw({}, true).match(/disabled=""/g)).toHaveLength(3);
  });

  it("shows markup and Markdown links as the characters they are", () => {
    const markup = draw({
      question: "<b>x</b> [open](https://x.invalid)",
      answers: ["<i>y</i>"],
      asked_by: "<u>Flow</u>",
      date: null,
    });
    expect(words(markup)).toBe(
      "&lt;u&gt;Flow&lt;/u&gt; asks &lt;b&gt;x&lt;/b&gt; [open](https://x.invalid) &lt;i&gt;y&lt;/i&gt; Skip",
    );
    expect(markup).not.toMatch(/<(a|b|i|u|time)[\s>]/);
  });
});
