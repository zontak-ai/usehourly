import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderEmail } from "@/lib/email-template";
import type { InvoiceSnapshot } from "@/lib/invoice";
import { runInvoiceReminders } from "@/server/invoice-reminders";

import { APP, invoiceMailWorld, SECRET } from "./helpers/invoice-mail-world";
import { pdfSnapshot } from "./helpers/invoice-snapshot";

const prismaMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ getPrisma: prismaMock }));
vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["invoiceEmail"]),
);

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", SECRET);
});

const SAVES = "Your rate saves you $410.00 on this invoice.";
const base = (over: Partial<InvoiceSnapshot>) =>
  pdfSnapshot({
    currency: "USD",
    lines: [{ projectId: "p1", project: "Design", minutes: 600, rateCents: 8000, amountCents: 80000 }],
    totalMinutes: 600,
    ...over,
  });
const worked = base({
  listRateCents: 10000,
  credits: [
    { kind: "credit", projectId: "p1", reason: "counted too high", minutes: 0, rateCents: 8000, amountCents: 5000 },
    {
      kind: "freeHours",
      projectId: "p1",
      reason: "Free hours, on us",
      minutes: 120,
      rateCents: 8000,
      amountCents: 16000,
    },
  ],
  subtotalCents: 59000,
  totalCents: 59000,
});

/** A world whose invoice "a" holds this snapshot. */
function worldWith(snapshot: InvoiceSnapshot) {
  const w = invoiceMailWorld();
  const inv = w.invoices.find((i) => i.id === "a");
  if (inv) inv.snapshot = JSON.stringify(snapshot);
  prismaMock.mockReturnValue(w.prisma);
  return w;
}

describe("the sent invoice email with a usual rate", () => {
  it("strikes the usual rate in HTML, says it in words in text and thanks with the exact amount", async () => {
    const w = worldWith(worked);
    await w.as("u1").invoiceMail.send({ invoiceId: "a" });
    const m = w.sent[0];
    expect(m.html).toContain("<s>$100.00/h</s>");
    expect(m.html).toContain(SAVES);
    expect(m.text).toContain("Design: $80.00/h (usual rate $100.00/h)");
    expect(m.text).toContain(SAVES);
  });

  it("has the savings line but no strike for a credit-only invoice", async () => {
    const credit = base({
      credits: [{ kind: "credit", projectId: "p1", reason: "r", minutes: 0, rateCents: 8000, amountCents: 41000 }],
      subtotalCents: 39000,
      totalCents: 39000,
    });
    const w = worldWith(credit);
    await w.as("u1").invoiceMail.send({ invoiceId: "a" });
    expect(w.sent[0].html).toContain(SAVES);
    expect(w.sent[0].html).not.toContain("<s>");
  });

  it("says nothing about savings with no usual rate, credit or free hours", async () => {
    const w = worldWith(base({}));
    await w.as("u1").invoiceMail.send({ invoiceId: "a" });
    expect(w.sent[0].html).not.toContain("saves you");
    expect(w.sent[0].text).not.toContain("saves you");
  });

  it("never puts either in a reminder", async () => {
    const w = worldWith(worked);
    const inv = w.invoices.find((i) => i.id === "a");
    if (inv) inv.remind_overdue = true;
    await runInvoiceReminders({
      prisma: w.prisma as never,
      mailer: w.mailer(),
      appUrl: APP,
      secret: SECRET,
      now: new Date("2026-10-20T12:00:00Z"),
    });
    const m = w.sent.find((x) => x.subject.startsWith("Reminder"));
    expect(m).toBeDefined();
    expect(m?.html).not.toContain("saves you");
    expect(m?.html).not.toContain("<s>");
    expect(m?.text).not.toContain("saves you");
  });
});

describe("the email template's struck rates", () => {
  it("escapes the label", () => {
    const { html } = renderEmail({
      title: "t",
      greeting: "Hi",
      blocks: [{ struckRates: [{ label: "<b>x", rate: "$1/h", usual: "$2/h" }] }],
    });
    expect(html).toContain("&lt;b&gt;x");
    expect(html).not.toContain("<b>x");
  });
});
