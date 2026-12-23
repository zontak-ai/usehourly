import { describe, expect, it } from "vitest";

import { feature } from "@/lib/features";
import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";
import { callerFor, TOOLS } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";

/**
 * While agentInbox is off (its real value), the draft list, the agents' log, every decision procedure and every question
 * procedure answer NOT_FOUND and change nothing, and no MCP client is offered their tools. The "on" journeys live in
 * entry-draft-decide-journey.test.ts, list-drafts-journey.test.ts, agent-log-journey.test.ts and
 * agent-questions-journey.test.ts, because a hoisted vi.mock covers a whole file.
 */

describe("draft decisions and questions while agentInbox is off", () => {
  it("answers NOT_FOUND on every procedure and leaves the draft a draft", async () => {
    expect(feature("agentInbox")).toBe(false);
    const { db, c } = sqliteWorld();
    db.exec(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
      VALUES ('d1', 'u1', 'p1', '2026-10-09', 60, '', 'draft', '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z')`);
    const notFound = { code: "NOT_FOUND" };

    await expect(c.entry.drafts()).rejects.toMatchObject(notFound);
    await expect(c.agentLog.list({})).rejects.toMatchObject(notFound);
    const shown = { id: "d1", updatedAt: "2026-10-01T10:00:00.000Z" };
    await expect(c.entry.approveDraft(shown)).rejects.toMatchObject(notFound);
    await expect(c.entry.approveDay({ date: "2026-10-09", drafts: [shown] })).rejects.toMatchObject(notFound);
    await expect(c.entry.approveAll({ drafts: [shown] })).rejects.toMatchObject(notFound);
    await expect(c.entry.editAndApprove({ ...shown, minutes: 5 })).rejects.toMatchObject(notFound);
    await expect(c.entry.rejectDraft({ id: "d1" })).rejects.toMatchObject(notFound);

    expect(db.prepare("SELECT state FROM time_entries WHERE id = 'd1'").get()).toEqual({ state: "draft" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM entry_decisions").get()).toEqual({ n: 0 });
  });

  it("answers NOT_FOUND on every question procedure and saves or closes nothing", async () => {
    const { db, prisma, c } = sqliteWorld();
    db.exec(`INSERT INTO agent_questions (id, user_id, asked_by, question, answers, created_at)
      VALUES ('q1', 'u1', 'Claude', 'Which project?', '["Website"]', '2026-10-01T10:00:00.000Z')`);
    const notFound = { code: "NOT_FOUND", message: "Not found." };
    const asToken = callerFor(prisma, "u1", { tokenId: "t1", tokenName: "Claude" });

    await expect(asToken.question.ask({ question: "Which client?", answers: ["Acme"] })).rejects.toMatchObject(
      notFound,
    );
    await expect(asToken.question.list()).rejects.toMatchObject(notFound);
    await expect(c.question.answer({ id: "q1", answer: "Website" })).rejects.toMatchObject(notFound);
    await expect(c.question.skip({ id: "q1" })).rejects.toMatchObject(notFound);

    expect(db.prepare("SELECT id, closed_at FROM agent_questions").all()).toEqual([{ id: "q1", closed_at: null }]);
  });

  it.each(["list_drafts", "ask_owner", "list_questions"])("offers no %s tool and no output schema for it", (name) => {
    expect(TOOLS.map((t) => t.name)).not.toContain(name);
    expect(Object.keys(OUTPUT_SCHEMAS)).not.toContain(name);
  });
});
