import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BillTable } from "@/app/(main)/timesheet/[token]/_components/bill-table";
import SharedTimesheetPage from "@/app/(main)/timesheet/[token]/page";
import type { ShareSnapshot } from "@/lib/timesheet-share";

type Bill = NonNullable<ShareSnapshot["bill"]>;

const stored = vi.hoisted(() => ({ snapshot: "" }));

vi.mock("@/lib/prisma", () => ({ getPrisma: async () => ({}) }));
vi.mock("@/server/timesheet-share", () => ({
  findShareByToken: async () => ({
    snapshot: stored.snapshot,
    revoked_at: null,
    expires_at: Math.floor(Date.now() / 1000) + 86_400,
    approved_at: null,
    approved_name: null,
    approved_note: null,
  }),
}));
// The real form is a client component with hooks; the page only has to place it.
vi.mock("@/app/(main)/timesheet/[token]/_components/approve-form", () => ({ ApproveForm: () => null }));

const USD_BILL: Bill = {
  currency: "USD",
  lines: [
    { project: "App", minutes: 75, rateCents: 8000, amountCents: 10000 },
    { project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 },
  ],
  totalMinutes: 165,
  totalCents: 25000,
};

const EUR_BILL: Bill = {
  currency: "EUR",
  lines: [{ project: "Website", minutes: 90, rateCents: 10000, amountCents: 15000 }],
  totalMinutes: 90,
  totalCents: 15000,
};

const HOURS = {
  version: 1,
  owner: "Dana",
  title: "Acme · December",
  from: "2026-12-01",
  to: "2026-12-02",
  days: ["2026-12-01", "2026-12-02"],
  rows: [
    { client: "Acme", project: "App", minutes: [75, 0], total: 75 },
    { client: "Acme", project: "Website", minutes: [45, 75], total: 120 },
  ],
  dayTotals: [120, 75],
  total: 195,
  notes: [{ date: "2026-12-01", client: "Acme", project: "App", minutes: 75, note: "Login screen" }],
};

// React's server render puts a comment marker between pieces of text.
const clean = (markup: string) => markup.replace(/<!-- -->/g, "");
/** What a person reads: the markup without its tags, so "</h2>" is not taken for a "/h" rate. */
const words = (markup: string) => markup.replace(/<[^>]*>/g, " ");
const cells = (row: string) => [...row.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map((cell) => cell[1]);
const rowsOf = (markup: string) => [...markup.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((row) => cells(row[1]));

const billHtml = (bill: Bill) => clean(renderToStaticMarkup(createElement(BillTable, { bill })));

async function pageHtml(snapshot: object) {
  stored.snapshot = JSON.stringify(snapshot);
  return clean(renderToStaticMarkup(await SharedTimesheetPage({ params: Promise.resolve({ token: "t" }) })));
}

beforeEach(() => {
  stored.snapshot = "";
});

describe("the Bill card on a shared timesheet", () => {
  it("lists each project's hours, rate and amount in stored order, then the stored total", () => {
    const out = billHtml(USD_BILL);
    expect(out).toContain('<section aria-label="Bill"');
    expect(out).toMatch(/<h2[^>]*>Bill<\/h2>/);
    expect(rowsOf(out)).toEqual([
      ["Project", "Hours", "Rate", "Amount"],
      ["App", "1:15", "$80.00/h", "$100.00"],
      ["Website", "1:30", "$100.00/h", "$150.00"],
      ["Total", "2:45", "", "$250.00"],
    ]);
    expect(out).toMatch(/<tfoot><tr[^>]*><td[^>]*>Total<\/td>/);
  });

  it("writes the total as stored, never the sum of the lines", () => {
    const rows = rowsOf(billHtml({ ...USD_BILL, totalMinutes: 60, totalCents: 12345 }));
    expect(rows.at(-1)).toEqual(["Total", "1:00", "", "$123.45"]);
  });

  it("writes every amount in the bill's own currency", () => {
    const out = billHtml(EUR_BILL);
    expect(rowsOf(out)).toEqual([
      ["Project", "Hours", "Rate", "Amount"],
      ["Website", "1:30", "€100.00/h", "€150.00"],
      ["Total", "1:30", "", "€150.00"],
    ]);
    expect(out).not.toContain("$");
  });

  it("stays on the printed page, kept whole so no row is cut off from the total", () => {
    const out = billHtml(USD_BILL);
    expect(out).not.toContain("print:hidden");
    expect(out).toMatch(/<section aria-label="Bill" class="[^"]*\bbreak-inside-avoid\b/);
  });
});

describe("the shared timesheet page", () => {
  it("shows the Bill card under the hours grid and above the notes when the link has amounts", async () => {
    const out = await pageHtml({ ...HOURS, bill: USD_BILL });
    const grid = out.indexOf("</table>");
    const bill = out.indexOf('aria-label="Bill"');
    const notes = out.indexOf("What was worked on");
    expect(grid).toBeGreaterThan(-1);
    expect(bill).toBeGreaterThan(grid);
    expect(notes).toBeGreaterThan(bill);
    const section = out.slice(bill, notes);
    expect(rowsOf(section)).toEqual([
      ["Project", "Hours", "Rate", "Amount"],
      ["App", "1:15", "$80.00/h", "$100.00"],
      ["Website", "1:30", "$100.00/h", "$150.00"],
      ["Total", "2:45", "", "$250.00"],
    ]);
    expect(section).not.toContain("print:hidden");
    expect(words(out)).toContain("This page shows hours and amounts, and works until");
    expect(words(out)).not.toContain("hours only");
  });

  it.each([
    ["bill: null", { ...HOURS, bill: null }],
    ["no bill key (a link saved before bills existed)", HOURS],
  ])("shows hours only, with no rate, amount or currency, for a link with %s", async (_name, snapshot) => {
    const out = await pageHtml(snapshot);
    expect(out).toContain("What was worked on");
    expect(out).not.toContain('aria-label="Bill"');
    expect(out).not.toContain("$");
    expect(out).not.toContain("USD");
    const read = words(out);
    for (const word of ["/h", "Amount", "Rate", "amounts"]) expect(read, word).not.toContain(word);
    expect(read).toContain("This page shows hours only, and works until");
  });
});
