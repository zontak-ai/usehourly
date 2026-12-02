import { describe, expect, it, vi } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";
import { TOOLS_BY_NAME, type ToolContext } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";
import { input, setup, VAT } from "./helpers/invoice-tax-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

const features = vi.hoisted(() => ({ tax: true }));
vi.mock("@/lib/features", async (orig) => {
  const real = await orig<typeof import("@/lib/features")>();
  return {
    ...real,
    feature: (name: Parameters<typeof real.feature>[0]) => (name === "invoiceTax" ? features.tax : real.feature(name)),
  };
});

/**
 * An AI assistant makes an invoice with credits, free hours and tax, and keeps a credit on a client. 1:30 at €100/h is
 * €150.00; a €20.00 credit and 30 free minutes (€50.00) leave €80.00, VAT at 20% is €16.00, the total €96.00.
 */

const ctx = { access: "write" } as ToolContext;
const run = (name: string, caller: unknown, args: Record<string, unknown>) =>
  TOOLS_BY_NAME.get(name)?.run(caller as never, args as never, ctx);

const created = {
  client: "Acme",
  from: input.from,
  to: input.to,
  issue_date: input.issueDate,
  number: input.number,
  notes: "",
  include_detail: true,
  compact_notes: false,
  credits: [],
  add_tax: false,
};
const credit = { kind: "credit", project: "p1", reason: "Late delivery", amount: 20 };
const freeHours = { kind: "free_hours", project: "p1", minutes: 30 };

type Reply = {
  total: number;
  subtotal: number | null;
  tax: { name: string; rate: number; amount: number } | null;
  credits: { kind: string; reason: string; rate: number; amount: number; minutes: number }[];
  lines: unknown[];
};

/** The account of `setup(VAT)` with its client list, which the tools read to find Acme and its projects. */
function world() {
  const s = setup(VAT);
  const projects = [
    { id: "p1", name: "Website", hourly_rate: 10000, billable: true },
    { id: "p2", name: "Blog", hourly_rate: 8000, billable: true },
  ];
  (s.prisma.client as Record<string, unknown>).findMany = vi.fn(async () => [{ id: "c1", name: "Acme", projects }]);
  const storedInvoices = () => s.prisma.invoice.create.mock.calls.length;
  return { ...s, storedInvoices };
}

describe("create_invoice with credits", () => {
  it("comes to what the app's maths gives, with the credits listed", async () => {
    features.tax = true;
    const { caller, prisma } = world();
    const reply = (await run("create_invoice", caller, {
      ...created,
      add_tax: true,
      credits: [credit, freeHours],
    })) as Reply;

    const app = (
      await caller.invoice.preview({
        ...input,
        addTax: true,
        credits: [
          { kind: "credit", projectId: "p1", reason: "Late delivery", amountCents: 2000 },
          { kind: "freeHours", projectId: "p1", reason: "", minutes: 30 },
        ],
      })
    ).snapshot;
    expect(reply.subtotal).toBe(80);
    expect(reply.tax).toEqual({ name: "VAT", rate: 2000, amount: 16 });
    expect(reply.total).toBe(96);
    expect(reply.subtotal).toBe((app.subtotalCents ?? 0) / 100);
    expect(reply.tax?.amount).toBe((app.tax?.cents ?? 0) / 100);
    expect(reply.total).toBe(app.totalCents / 100);

    expect(reply.credits).toEqual([
      { kind: "credit", project_id: "p1", reason: "Late delivery", minutes: 0, rate: 100, amount: 20 },
      { kind: "freeHours", project_id: "p1", reason: "Free hours, on us", minutes: 30, rate: 100, amount: 50 },
    ]);
    const stored = JSON.parse(prisma.invoice.create.mock.calls[0][0].data.snapshot);
    expect(stored.credits).toEqual(app.credits);
    expect(stored.credits).toHaveLength(2);
  });

  it("changes nothing for a call without credits or tax", async () => {
    features.tax = true;
    const { caller } = world();
    const reply = (await run("create_invoice", caller, created)) as Reply;
    expect(reply.total).toBe(150);
    expect(reply.lines).toEqual([
      { projectId: "p1", project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 },
    ]);
    expect([reply.subtotal, reply.tax, reply.credits]).toEqual([null, null, []]);
  });

  it("adds no tax when the tax switch is off", async () => {
    features.tax = false;
    const { caller } = world();
    const reply = (await run("create_invoice", caller, { ...created, add_tax: true, credits: [credit] })) as Reply;
    expect(reply.tax).toBeNull();
    expect(reply.subtotal).toBe(130);
    expect(reply.total).toBe(130);
  });

  it("refuses a credit on a project that is not on the invoice, and stores nothing", async () => {
    features.tax = true;
    const w = world();
    await expect(
      run("create_invoice", w.caller, { ...created, credits: [{ ...credit, project: "p2" }] }),
    ).rejects.toThrow("That credit names a project that is not on this invoice.");
    expect(w.storedInvoices()).toBe(0);
  });

  it("refuses a credit with both minutes and amount, or with no reason, and stores nothing", async () => {
    features.tax = true;
    const w = world();
    await expect(
      run("create_invoice", w.caller, { ...created, credits: [{ ...credit, minutes: 30 }] }),
    ).rejects.toThrow("Give the credit in hours or as an amount, not both.");
    await expect(
      run("create_invoice", w.caller, { ...created, credits: [{ kind: "credit", project: "p1", amount: 5 }] }),
    ).rejects.toThrow("Say why the credit is given.");
    expect(w.storedInvoices()).toBe(0);
  });
});

function creditWorld() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u2', 'Other Co');`);
  const tokenFor = async (access: "read" | "write") =>
    (await w.callerFor("u1").account.createApiToken({ name: `${access} token`, access, expires: "never" })).token;
  const rows = () => (w.db.prepare("SELECT COUNT(*) AS n FROM client_credits").get() as { n: number }).n;
  const add = async (token: string, args: Record<string, unknown>) =>
    callToolOverHttp(w.prisma, token, { tool: "add_client_credit", args });
  return { ...w, tokenFor, rows, add };
}

describe("add_client_credit", () => {
  it("keeps a pending credit on the client and returns it", async () => {
    const w = creditWorld();
    const r = await w.add(await w.tokenFor("write"), { client: "Acme", amount: 25, reason: "Late delivery" });
    expect(r.isError).toBeFalsy();
    const pending = await w.c.clients.pendingCredits({ clientId: "c1" });
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ amountCents: 2500, reason: "Late delivery" });
    expect(r.structuredContent).toEqual({ id: pending[0].id, client: "Acme", amount: 25, reason: "Late delivery" });
    expect(OUTPUT_SCHEMAS.add_client_credit.safeParse(r.structuredContent).success).toBe(true);
  });

  it("is refused for a read-only token, and writes no row", async () => {
    const w = creditWorld();
    const r = await w.add(await w.tokenFor("read"), { client: "Acme", amount: 25, reason: "Late delivery" });
    expect(r.isError).toBe(true);
    expect(w.rows()).toBe(0);
  });

  it("does not find another account's client, and writes no row", async () => {
    const w = creditWorld();
    const r = await w.add(await w.tokenFor("write"), { client: "c2", amount: 25, reason: "Late delivery" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain('No client matches "c2"');
    expect(w.rows()).toBe(0);
  });

  it("refuses an 11th pending credit with the server's message", async () => {
    const w = creditWorld();
    for (let i = 0; i < 10; i++)
      await w.c.clients.addCredit({ clientId: "c1", amountCents: 100, reason: `Credit ${i}` });
    const r = await w.add(await w.tokenFor("write"), { client: "Acme", amount: 25, reason: "One too many" });
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("A client can hold up to 10 credits. Use some on an invoice first.");
    expect(w.rows()).toBe(10);
  });
});
