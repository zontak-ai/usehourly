import { QueryClient } from "@tanstack/react-query";
import { createTRPCClient, TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MonthTotals } from "@/app/(main)/dashboard/month/_components/month-totals";
import { refreshFiguresLink } from "@/lib/figures-refresh";
import { persistable } from "@/lib/offline-cache";
import type { AppRouter } from "@/server/routers/_app";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * The Time page's totals strip (issue 823): what it shows in each state, and that a change the server confirms reloads
 * its figures. The component runs on the small stand-in for React's hooks, over a stand-in for the tRPC client. The
 * figures themselves are in time-strip-journey.test.ts, the layout in e2e/month-totals.spec.ts.
 */
const api = vi.hoisted(() => ({
  /** What `timeStrip.month` answers. */
  answer: {} as { data?: unknown; isError?: boolean; isPlaceholderData?: boolean },
  asked: [] as unknown[],
  retried: 0,
}));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    timeStrip: {
      month: {
        useQuery: (input: unknown) => {
          api.asked.push(input);
          return { isError: false, isPlaceholderData: false, refetch: async () => void api.retried++, ...api.answer };
        },
      },
    },
  },
}));

const DECEMBER = {
  minutes: 3600,
  readyCents: 283125,
  waitingCents: 496125,
  waitingMinutes: 0,
  currency: "USD",
  hasRates: true,
};

const strip = (firstRun = false) => screen(mount(MonthTotals, { first: "2026-12-01", today: "2026-12-15", firstRun }));
const FIGURES = /60:00|2,831\.25|4,961\.25/;

beforeEach(() => {
  Object.assign(api, { answer: { data: DECEMBER }, asked: [], retried: 0 });
});

describe("the Time page's totals strip", () => {
  it("shows the month's hours, ready money leading to Totals and unpaid money leading to its invoices", () => {
    const page = strip();
    expect(api.asked[0]).toEqual({ month: "2026-12" });
    expect(page.text()).toContain("This month 60:00");
    expect(page.text()).toContain("Ready to invoice $2,831.25");
    expect(page.text()).toContain("Unpaid $4,961.25");
    expect(page.link("Ready to invoice $2,831.25")).toBe("/dashboard/report");
    expect(page.link("Unpaid $4,961.25")).toBe("/dashboard/invoices?month=2026-12");
  });

  it("writes the amounts in the account's currency", () => {
    api.answer = { data: { ...DECEMBER, currency: "EUR" } };
    const text = strip().text();
    expect(text).toContain("Ready to invoice €2,831.25");
    expect(text).toContain("Unpaid €4,961.25");
  });

  it("shows the hours only without a rate", () => {
    api.answer = { data: { ...DECEMBER, hasRates: false } };
    const page = strip();
    expect(page.text()).toBe("This month 60:00");
    expect(page.link("Ready to invoice $2,831.25")).toBeUndefined();
  });

  it("names the time in drafts beside the hours and leads to the Inbox, also without a rate", () => {
    for (const hasRates of [true, false]) {
      api.answer = { data: { ...DECEMBER, hasRates, waitingMinutes: 195 } };
      const page = strip();
      expect(page.text()).toContain("This month 60:00+ 3:15 waiting");
      expect(page.link("+ 3:15 waiting")).toBe("/dashboard/inbox");
    }
  });

  it("says nothing about waiting without drafts, or while another month loads", () => {
    expect(strip().text()).not.toContain("waiting");
    api.answer = { data: { ...DECEMBER, waitingMinutes: 195 }, isPlaceholderData: true };
    expect(strip().text()).not.toContain("waiting");
  });

  it("shows 0:00 and no money before the first entry, also with a rate set", () => {
    api.answer = { data: { ...DECEMBER, minutes: 0, readyCents: 0, waitingCents: 0 } };
    expect(strip(true).text()).toBe("This month 0:00");
  });

  it("while another month loads keeps its labels and shows none of the previous month's figures", () => {
    api.answer = { data: DECEMBER, isPlaceholderData: true };
    const page = strip();
    for (const label of ["This month", "Ready to invoice", "Unpaid"]) {
      expect(page.text()).toContain(label);
    }
    expect(page.text()).not.toMatch(FIGURES);
    expect(page.skeletons()).toBe(3);
  });

  it("on the first load shows only This month, without a figure", () => {
    api.answer = {};
    const page = strip();
    expect(page.text()).toBe("This month");
    expect(page.skeletons()).toBe(1);
  });

  it("a failed load offers a retry and never shows 0:00", () => {
    api.answer = { isError: true };
    const page = strip();
    expect(page.alerts()).toEqual(["Couldn't load the month's totals.Try again"]);
    expect(page.text()).not.toContain("0:00");
    page.press("Try again");
    expect(api.retried).toBe(1);
  });

  it("keeps the figures it has when loading them again fails", () => {
    api.answer = { data: DECEMBER, isError: true };
    const page = strip();
    expect(page.alerts()).toEqual([]);
    expect(page.text()).toContain("This month 60:00");
  });

  it("is kept in the offline copy", () => {
    expect(persistable([["timeStrip", "month"], { input: { month: "2026-12" }, type: "query" }])).toBe(true);
  });
});

describe("a change the server confirms reloads the figures of the strip, of Totals and of Clients", () => {
  const MONTH = { from: "2026-12-01", to: "2026-12-31" };
  const KEYS = [
    [["entry", "running"], { type: "query" }],
    [["timeStrip", "month"], { input: { month: "2026-12" }, type: "query" }],
    [["totals", "summary"], { input: { period: "month", today: "2026-12-01" }, type: "query" }],
    [["invoice", "unbilled"], { input: { today: "2026-12-01" }, type: "query" }],
    [["project", "totals"], { input: MONTH, type: "query" }],
    [["project", "budgets"], { input: MONTH, type: "query" }],
  ];

  /** The provider's link over a stand-in for HTTP, which refuses every call when `refuses`; all figures are cached. */
  function setup({ refuses = false } = {}) {
    const queryClient = new QueryClient();
    const terminal: TRPCLink<AppRouter> = () => () =>
      observable((observer) => {
        if (refuses) return observer.error(new TRPCClientError("Refused."));
        observer.next({ result: { type: "data", data: { ok: true } } } as never);
        observer.complete();
      });
    const client = createTRPCClient<AppRouter>({ links: [refreshFiguresLink(queryClient), terminal] });
    const cache = () => {
      for (const key of KEYS) queryClient.setQueryData(key, DECEMBER);
    };
    /** For the running timer, the strip's figures, those of Totals and the three of Clients, in the order of `KEYS`. */
    const isOutOfDate = () => KEYS.map((key) => queryClient.getQueryState(key)?.isInvalidated);
    cache();
    return { client, cache, isOutOfDate };
  }

  it("marks them out of date after a logged entry, a new invoice, a payment and a changed project", async () => {
    const { client, cache, isOutOfDate } = setup();
    const changes = [
      () => client.entry.create.mutate({ projectId: "p1", date: "2026-12-15", minutes: 60 }),
      () =>
        client.invoice.create.mutate({
          clientId: "c1",
          from: "2026-12-01",
          to: "2026-12-31",
          number: "INV-1",
          issueDate: "2026-12-15",
        }),
      () => client.invoice.markPaid.mutate({ id: "i1", paidDate: "2026-12-15" }),
      () => client.project.update.mutate({ id: "p1", hourlyRate: 8000 }),
    ];
    for (const change of changes) {
      cache();
      expect(isOutOfDate()).toEqual([false, false, false, false, false, false]);
      await change();
      expect(isOutOfDate()).toEqual([true, true, true, true, true, true]);
    }
  });

  it("leaves them alone after a query", async () => {
    const { client, isOutOfDate } = setup();
    await client.entry.running.query();
    expect(isOutOfDate()).toEqual([false, false, false, false, false, false]);
  });

  it("leaves them alone after a refused change, whose refusal still arrives", async () => {
    const { client, isOutOfDate } = setup({ refuses: true });
    await expect(client.entry.delete.mutate({ id: "e1" })).rejects.toThrow("Refused.");
    expect(isOutOfDate()).toEqual([false, false, false, false, false, false]);
  });
});
