import { describe, expect, it, vi } from "vitest";

import { markInvoiced } from "@/server/unbilled";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentInbox", "multiDay"]),
);

/**
 * Money is billed only on approved time: a draft an assistant logged is never counted as unbilled, never shown in the
 * MCP unbilled answer and never put on an invoice, while confirmed time is billed as before. The real procedures, the
 * real MCP endpoint and the real Prisma client run over a migrated SQLite standing in for D1. Client c1 is at $100/h,
 * and e2 (2:00 on 2026-10-03) is already on inv1.
 */

const DAY = "2026-10-09";
const period = { from: "2026-10-01", to: "2026-10-31" };
const request = { clientId: "c1", ...period, number: "INV-9", issueDate: "2026-11-02" };

type Stored = { state: string; invoice_id: string | null };
type UnbilledAnswer = { total_minutes: number; total: number; projects: { entry_ids: string[] }[] };

/** One confirmed hour typed in the app and a 2 h draft from a drafts-only token, on the same day. */
async function world() {
  const w = sqliteWorld();
  const app = await w.c.entry.create({ projectId: "p1", date: DAY, minutes: 60 });
  const t = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
  const call = (tool: string, args: Record<string, unknown>) => callToolOverHttp(w.prisma, t.token, { tool, args });
  const logged = await call("log_time", { project: "p1", date: DAY, minutes: 120 });
  const draftId = (logged.structuredContent as { logged: { id: string } }).logged.id;
  const stored = (id: string) =>
    w.db.prepare("SELECT state, invoice_id FROM time_entries WHERE id = ?").get(id) as Stored;
  expect(stored(draftId)).toEqual({ state: "draft", invoice_id: null });
  expect(stored(app.id)).toEqual({ state: "confirmed", invoice_id: null });
  return { ...w, appId: app.id, draftId, call, stored };
}

describe("a draft from an assistant is never billed", () => {
  it("is not counted in the unbilled list", async () => {
    const w = await world();
    expect(await w.c.invoice.unbilled()).toEqual([
      expect.objectContaining({ clientId: "c1", minutes: 60, cents: 10000 }),
    ]);
  });

  it("is left out of the MCP unbilled answer", async () => {
    const w = await world();
    const reply = await w.call("unbilled_time", { client: "Acme", ...period });
    const answer = reply.structuredContent as UnbilledAnswer;
    expect(answer).toMatchObject({ total_minutes: 60, total: 100 });
    const ids = answer.projects.flatMap((p) => p.entry_ids);
    expect(ids).toEqual([w.appId]);
    expect(ids).not.toContain(w.draftId);
  });

  it("stays unbilled when an invoice is made for the client, while the confirmed hour is billed", async () => {
    const w = await world();
    const { id } = await w.c.invoice.create({ ...request, includeInvoiced: false });
    const stored = await w.prisma.invoice.findUniqueOrThrow({ where: { id } });
    expect({ minutes: stored.total_minutes, cents: stored.total_cents }).toEqual({ minutes: 60, cents: 10000 });
    expect(w.stored(w.appId)).toEqual({ state: "confirmed", invoice_id: id });
    expect(w.stored(w.draftId)).toEqual({ state: "draft", invoice_id: null });
  });

  it("is left out of a preview that includes time already on an invoice", async () => {
    const w = await world();
    const { snapshot } = await w.c.invoice.preview({ ...request, includeInvoiced: true });
    expect(snapshot.totalMinutes).toBe(180);
  });

  it("is never marked on an invoice, even when its id is passed straight in", async () => {
    const w = await world();
    await markInvoiced(w.prisma, "u1", "inv1", [w.draftId]);
    expect(w.stored(w.draftId)).toEqual({ state: "draft", invoice_id: null });
  });
});
