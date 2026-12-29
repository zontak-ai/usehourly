import type { ReactNode } from "react";

import { describe, expect, it, vi } from "vitest";

import { ReportView } from "@/app/(main)/dashboard/report/_components/report-view";

import { sqliteWorld } from "./billed-world";
import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";
import { callToolOverHttp } from "./helpers/mcp-http-call";

/**
 * Totals for a year in which time is logged but none of it is approved (issue 1288). The real procedures, the real MCP
 * endpoint and the real Prisma client run over a migrated SQLite standing in for D1; the real page draws the answer of
 * `report.annual` on the small stand-in for React's hooks, over a stand-in for the tRPC client.
 */

const api = vi.hoisted(() => ({ report: undefined as unknown }));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("next/link", () => ({ default: "a" }));
// No #part in the address: the split view shows its list and "Your year".
vi.mock("@/components/use-location-hash", () => ({ useLocationHash: () => "", pushLocationHash: vi.fn() }));
vi.mock("@/components/currency-provider", async () => {
  const { formatMoney } = await import("@/lib/money");
  return {
    ClientCurrency: ({ children }: { children: ReactNode }) => children,
    useMoney: () => (cents: number) => formatMoney(cents, "USD"),
  };
});
vi.mock("@/lib/trpc", () => {
  const query = (data?: unknown) => ({ useQuery: () => ({ data, error: null, isLoading: false }) });
  return {
    trpc: {
      account: { me: query() },
      report: { annual: { useQuery: () => query(api.report).useQuery() }, email: { useMutation: () => ({}) } },
      expense: { list: query() },
      clients: { list: query() },
    },
  };
});

// The world's own invoice and entry are in 2026, so 2025 holds only what a test adds.
const YEAR = 2025;
const DAY = `${YEAR}-03-02`;
const CARD = `No approved time in ${YEAR} yet. 3:45 is waiting in your Inbox.`;
const OLD_CARD = `No time logged or invoices issued in ${YEAR}.`;
const LINK = "3:45 is waiting in your Inbox";

/** Jo's year with one 3:45 draft that an agent logged. */
async function world() {
  const w = sqliteWorld();
  const { token } = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
  const call = (tool: string, args: Record<string, unknown>) => callToolOverHttp(w.prisma, token, { tool, args });
  const logged = await call("log_time", { project: "p1", date: DAY, minutes: 225 });
  const draftId = (logged.structuredContent as { logged: { id: string } }).logged.id;
  /** The Totals page for the year, as it is drawn from what the server answers now. */
  const totals = async () => {
    api.report = await w.c.report.annual({ year: YEAR });
    vi.stubGlobal("window", { location: { search: `?year=${YEAR}` } });
    const page = screen(mount(ReportView, {}));
    vi.unstubAllGlobals();
    return page;
  };
  return { ...w, call, draftId, totals };
}

describe("Totals for a year with only drafts", () => {
  it("shows how much time waits and leads to the Inbox", async () => {
    const w = await world();
    const page = await w.totals();
    expect(page.text()).toContain(CARD);
    expect(page.link(LINK)).toBe("/dashboard/inbox");
    expect(page.text()).not.toContain("No time logged");
  });

  it("shows the summary once the draft is approved", async () => {
    const w = await world();
    await w.c.entry.approveDraft(await w.versionShown(w.draftId));
    const text = (await w.totals()).text();
    expect(text).toContain("Clients and projects");
    // The figure and its label under it, in the list of sections.
    expect(text).toContain("3:45worked");
    expect(text).not.toContain("waiting in your Inbox");
    expect(text).not.toContain("No approved time");
  });

  it("says again that no time was logged once the draft is rejected", async () => {
    const w = await world();
    await w.c.entry.rejectDraft(await w.versionShown(w.draftId));
    const page = await w.totals();
    expect(page.text()).toContain(OLD_CARD);
    expect(page.text()).not.toContain("Inbox");
    expect(page.link(LINK)).toBeUndefined();
  });

  it("with an invoice in the year, shows the summary and never says that no time was logged", async () => {
    const w = await world();
    w.db.exec(
      `INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
         total_minutes, total_cents, snapshot, search_text)
         VALUES ('inv0', 'u1', 'c1', 'Acme', 'INV-${YEAR}-001', '${DAY}', '${DAY}', '${DAY}', 60, 10000, '{}', '');`,
    );
    const text = (await w.totals()).text();
    expect(text).toContain(`No approved time in ${YEAR}.`);
    for (const claim of ["No time logged", "Nothing logged", "No activity"]) expect(text).not.toContain(claim);
  });

  it("answers an assistant's annual_report with the waiting minutes of this account only", async () => {
    const w = await world();
    w.db.exec(
      `INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u2', 'Globex');
       INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u2', 'c2', 'App', 100, 1);`,
    );
    const other = await w.callerFor("u2").account.createApiToken({ name: "Bot", access: "write", expires: "never" });
    const args = { project: "p2", date: DAY, minutes: 90 };
    expect((await callToolOverHttp(w.prisma, other.token, { tool: "log_time", args })).isError).toBe(false);

    const answer = await w.call("annual_report", { year: YEAR });

    expect(answer.structuredContent).toMatchObject({ waitingMinutes: 225, totals: { entryCount: 0 } });
  });
});
