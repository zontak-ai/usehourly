import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InvoiceListPane } from "@/app/(main)/dashboard/invoices/_components/invoice-list-pane";
import { InvoicesView } from "@/app/(main)/dashboard/invoices/_components/invoices-view";
import { SplitRow, SplitView } from "@/components/split-view";
import type { InvoiceTotals, ListInvoice } from "@/lib/invoice-list";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * Invoices narrowed to one month of issue (`?month=`, where Time's "Unpaid" leads): what the page says while the next
 * list and its sums load, the addresses and history steps, and the words of the list pane. The page runs on the small
 * stand-in for React's hooks, over a stand-in for the browser's address and for the tRPC client. The sums themselves
 * are in time-strip-journey.test.ts.
 */
const api = vi.hoisted(() => ({
  /** What the server has answered, by the query's input. */
  lists: new Map<string, unknown[]>(),
  totals: new Map<string, unknown>(),
  totalsError: null as Error | null,
  retried: 0,
  /** The rows of the last answered list, which stand in while another one loads (`keepPreviousData`). */
  previous: undefined as unknown[] | undefined,
  asked: [] as unknown[],
}));
/** What `useSearchParams` returns: the same object until the address changes, as with Next's router. */
const router = vi.hoisted(() => ({ params: new URLSearchParams() }));

vi.mock("react", async (real) => {
  const { hookRuntime } = await import("./helpers/hook-runtime");
  return {
    ...(await real<object>()),
    ...hookRuntime,
    useDeferredValue: <T>(value: T) => value,
  };
});
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => router.params,
  usePathname: () => window.location.pathname,
}));
vi.mock("@/components/currency-provider", () => ({ useAccountCurrency: () => "USD" }));
vi.mock("@/app/(main)/dashboard/invoices/_components/invoice-pane", () => ({
  InvoicePane: () => null,
  useShownInvoice: () => ({ doc: undefined, missing: false }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    clients: { list: { useQuery: () => ({ data: [] }) } },
    invoice: {
      unbilled: { useQuery: () => ({ data: undefined }) },
      listPage: {
        useInfiniteQuery: (input: unknown) => {
          api.asked.push(input);
          const answer = api.lists.get(JSON.stringify(input));
          if (answer) api.previous = answer;
          const rows = answer ?? api.previous;
          return {
            data: rows && { pages: [{ items: rows, nextCursor: null }] },
            isLoading: !rows,
            isPlaceholderData: !answer && !!rows,
            error: null,
            hasNextPage: false,
            isFetchingNextPage: false,
          };
        },
      },
      totals: {
        useQuery: (input: unknown) => ({
          data: api.totals.get(JSON.stringify(input)),
          error: api.totalsError,
          refetch: async () => void api.retried++,
        }),
      },
    },
  },
}));

const TODAY = "2026-12-15";
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };
const JUNE = { from: "2026-06-01", to: "2026-06-30" };
const NOVEMBER = { from: "2026-11-01", to: "2026-11-30" };

const invoice = (id: string, over: Partial<ListInvoice> = {}): ListInvoice => ({
  id,
  number: `INV-${id}`,
  client_id: "c1",
  client_name: "Acme",
  summary: null,
  issue_date: "2026-12-01",
  due_date: null,
  paid_date: null,
  period_from: "2026-11-01",
  period_to: "2026-11-30",
  total_minutes: 60,
  total_cents: 100_000,
  currency: "USD",
  ...over,
});

const late = invoice("late", { due_date: "2026-12-03", total_cents: 300_000 });
const waiting = invoice("waiting", { total_cents: 196_125 });
const november = invoice("november", { issue_date: "2026-11-30", total_cents: 10_000 });

const totalsOf = (
  [paid, unpaid, lateCents]: [number, number, number],
  [all, waitingCount, overdue, paidCount]: [number, number, number, number],
): InvoiceTotals => ({
  money: [{ currency: "USD", paid, unpaid, late: lateCents }],
  counts: { all, waiting: waitingCount, overdue, paid: paidCount },
});
const NOTHING: InvoiceTotals = { money: [], counts: { all: 0, waiting: 0, overdue: 0, paid: 0 } };
const DECEMBER_TOTALS = totalsOf([0, 496_125, 300_000], [2, 1, 1, 0]);
const ALL_TOTALS = totalsOf([0, 506_125, 300_000], [3, 2, 1, 0]);

/** The server's answer for the list of all months or of one, and its sums. */
function answer(range: { from: string; to: string } | undefined, rows: ListInvoice[], totals: InvoiceTotals) {
  api.lists.set(JSON.stringify({ ...range }), rows);
  api.totals.set(JSON.stringify({ today: TODAY, ...range }), totals);
}

/** The browser at `url`. `written` lists what the page itself wrote into the history. */
function browser(url: string) {
  const written: [how: "push" | "replace", address: string][] = [];
  const win = Object.assign(new EventTarget(), {
    location: new URL(url, "https://app.test"),
    history: {
      pushState: (_state: unknown, _title: string, next: string | URL) => write("push", next),
      replaceState: (_state: unknown, _title: string, next: string | URL) => write("replace", next),
    },
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  });
  function goTo(next: string | URL) {
    win.location = new URL(next, win.location);
    router.params = new URLSearchParams(win.location.search);
  }
  function write(how: "push" | "replace", next: string | URL) {
    goTo(next);
    written.push([how, `${win.location.pathname}${win.location.search}`]);
  }
  goTo(win.location);
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  return { goTo, written };
}

/** The page opened at `url`. `render` draws it again, as Next does after the address or a query changes. */
function open(url: string) {
  const at = browser(url);
  const view = mount(InvoicesView, {});
  const page = screen(view);
  return {
    ...at,
    page,
    render: () => view.rerender({}),
    pane: () => page.propsOf(InvoiceListPane),
    tabs: () => page.byRole("tab"),
  };
}

const AMOUNT = /\$\d/;
const BARE_TABS = ["All", "Waiting", "Late", "Paid"];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  api.lists.clear();
  api.totals.clear();
  Object.assign(api, { totalsError: null, retried: 0, previous: undefined, asked: [] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a month without invoices", () => {
  it("never says that the account has no invoices, also while all months load", () => {
    answer(JUNE, [], NOTHING);
    const { page, pane, tabs, render, written } = open("/dashboard/invoices?month=2026-06");
    expect(page.text()).toContain("Issued in June 2026");
    expect(page.text()).toContain("No invoices match that.");
    expect(page.text()).not.toContain("No invoices yet.");

    page.press("Show all months");
    render();
    expect(written).toEqual([["push", "/dashboard/invoices"]]);
    expect(api.asked.at(-1)).toEqual({});
    expect(pane().isStandIn).toBe(true);
    expect(page.text()).not.toContain("No invoices yet.");
    expect(page.text()).not.toContain("No invoices match that.");
    expect(page.text()).not.toContain("Issued in");
    expect(page.text()).not.toMatch(AMOUNT);
    expect(tabs()).toEqual(BARE_TABS);
    expect(page.skeletons()).toBe(6); // the money line, four counts and the list

    answer(undefined, [late, waiting, november], ALL_TOTALS);
    render();
    expect(page.text()).toContain("INV-november");
    expect(page.text()).toContain("$5,061.25 unpaid, $3,000.00 of it late");
    expect(tabs()).toEqual(["All3", "Waiting2", "Late1", "Paid0"]);
    expect(page.skeletons()).toBe(0);
  });
});

describe("a month with invoices", () => {
  it("narrows the rows, sums and counts to the month, and each row's address keeps it", () => {
    answer(DECEMBER, [late, waiting], DECEMBER_TOTALS);
    const { page, tabs } = open("/dashboard/invoices?month=2026-12");
    expect(api.asked.at(-1)).toEqual(DECEMBER);
    expect(page.text()).toContain("Issued in December 2026");
    expect(page.text()).toContain("$0.00 paid ·$4,961.25 unpaid, $3,000.00 of it late");
    expect(page.text()).toContain("12 days late");
    expect(tabs()).toEqual(["All2", "Waiting1", "Late1", "Paid0"]);
    expect(page.propsOf(SplitRow).href).toBe("/dashboard/invoices/late?month=2026-12");
    expect(page.link("Invoices")).toBe("/dashboard/invoices?month=2026-12");
  });

  it("ends the money line after unpaid without late money", () => {
    answer(NOVEMBER, [november], totalsOf([0, 10_000, 0], [1, 1, 0, 0]));
    const { page } = open("/dashboard/invoices?month=2026-11");
    expect(page.text()).toContain("$100.00 unpaidAll1"); // the tabs follow the money line
    expect(page.text()).not.toContain("of it late");
  });

  it("shows skeletons, not the month's sums or zeros, until all months answer", () => {
    answer(DECEMBER, [late, waiting], DECEMBER_TOTALS);
    const { page, pane, tabs, render } = open("/dashboard/invoices?month=2026-12");
    page.press("Show all months");
    render();

    for (const tab of ["all", "overdue"] as const) {
      pane().onTab(tab);
      expect(page.text()).toContain("INV-late"); // a row that fits the new choice stays
      expect(page.text()).not.toContain("unpaid");
      expect(tabs()).toEqual(BARE_TABS);
      expect(pane().money).toBeUndefined();
      expect(pane().counts).toBeUndefined();
      expect(page.skeletons()).toBe(5); // the money line and four counts
    }
  });

  it("starts at page 1 when the month changes, also through the browser's Back", () => {
    const many = Array.from({ length: 12 }, (_, index) => invoice(`${index}`));
    answer(DECEMBER, many, DECEMBER_TOTALS);
    answer(undefined, many, ALL_TOTALS);
    const { pane, render, goTo } = open("/dashboard/invoices?month=2026-12");
    pane().onPage(2);
    expect(pane().page.page).toBe(2);
    goTo("/dashboard/invoices");
    render();
    expect(pane().page.page).toBe(1);
    goTo("/dashboard/invoices?month=2026-12");
    render();
    expect(pane().page.page).toBe(1);
  });

  it("shows all months for a malformed month", () => {
    answer(undefined, [late, waiting, november], ALL_TOTALS);
    const { page } = open("/dashboard/invoices?month=2026-13");
    expect(api.asked.at(-1)).toEqual({});
    expect(page.text()).not.toContain("Issued in");
    expect(page.text()).toContain("INV-november");
  });
});

describe("an account without any invoice", () => {
  it("says so once the server has answered", () => {
    const { page, render } = open("/dashboard/invoices");
    expect(page.text()).not.toContain("No invoices yet.");
    answer(undefined, [], NOTHING);
    render();
    expect(page.text()).toContain("No invoices yet.");
  });
});

describe("the history steps", () => {
  it("keep the month, and opening the invoice already open adds none", () => {
    answer(DECEMBER, [late, waiting], DECEMBER_TOTALS);
    const { page, pane, render, written } = open("/dashboard/invoices?month=2026-12");
    pane().onOpen("late");
    render();
    pane().onOpen("late");
    expect(written).toEqual([["push", "/dashboard/invoices/late?month=2026-12"]]);
    page.propsOf(SplitView).back.onBack();
    expect(written.slice(1)).toEqual([["push", "/dashboard/invoices?month=2026-12"]]);
  });

  it("add none for the invoice already open without a month", () => {
    answer(undefined, [late], ALL_TOTALS);
    const { pane, written } = open("/dashboard/invoices/late");
    pane().onOpen("late");
    expect(written).toEqual([]);
  });
});

describe("the Late tab without rows", () => {
  it("says that nothing matches in one month", () => {
    answer(NOVEMBER, [november], totalsOf([0, 10_000, 0], [1, 1, 0, 0]));
    api.lists.set(JSON.stringify({ ...NOVEMBER, status: "overdue", today: TODAY }), []);
    const { page, pane } = open("/dashboard/invoices?month=2026-11");
    pane().onTab("overdue");
    expect(page.text()).toContain("No invoices match that.");
    expect(page.text()).not.toContain("Nothing is late. Nice.");
  });

  it("says nothing while the list loads, and that nothing is late once all months answer", () => {
    answer(undefined, [november], totalsOf([0, 10_000, 0], [1, 1, 0, 0]));
    const { page, pane, render } = open("/dashboard/invoices");
    pane().onTab("overdue");
    expect(page.text()).not.toContain("Nothing is late. Nice.");
    expect(page.text()).not.toContain("No invoices match that.");
    expect(page.skeletons()).toBe(1);

    api.lists.set(JSON.stringify({ status: "overdue", today: TODAY }), []);
    render();
    expect(page.text()).toContain("Nothing is late. Nice.");
    expect(page.skeletons()).toBe(0);
  });
});

describe("sums that failed to load", () => {
  it("offer a retry and show no zero", () => {
    api.lists.set(JSON.stringify(DECEMBER), [late]);
    api.totalsError = new Error("offline");
    const { page, pane, tabs } = open("/dashboard/invoices?month=2026-12");
    // On the All tab the server's own rows still give the figures; on the Late tab nothing does.
    expect(page.alerts()).toEqual([]);
    expect(page.text()).toContain("$3,000.00 of it late");
    pane().onTab("overdue");
    expect(page.alerts()).toEqual(["Couldn't load the invoice sums.Try again"]);
    expect(tabs()).toEqual(BARE_TABS);
    expect(page.text()).not.toContain("unpaid"); // no money line; the row keeps its own amount
    expect(page.text()).not.toContain("$0.00");
    expect(page.skeletons()).toBe(0);
    page.press("Try again");
    expect(api.retried).toBe(1);
  });
});
