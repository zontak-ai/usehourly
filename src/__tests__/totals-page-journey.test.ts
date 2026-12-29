import type { ReactNode } from "react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CurrencySelect } from "@/app/(main)/dashboard/report/_components/currency-choice";
import { PeriodTotals } from "@/app/(main)/dashboard/report/_components/period-totals";
import { TotalsView } from "@/app/(main)/dashboard/report/_components/totals-view";
import { SegmentedSwitch } from "@/components/segmented-switch";
import type { TotalsTab } from "@/lib/totals-address";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";
import { totalsWorld } from "./helpers/totals-world";

/**
 * The Totals page (issue 828): which view an address opens, what each period shows, and what it says without figures.
 * The page runs on the small stand-in for React's hooks, over a stand-in for the browser's address and for the tRPC
 * client; `totals.summary` itself is the real procedure on a migrated SQLite, asked with the input the page asked for.
 */

type Input = { period: "month" | "year" | "all"; today: string; currency?: "EUR" | "USD" };

const api = vi.hoisted(() => ({
  asked: [] as unknown[],
  answers: new Map<string, unknown>(),
  error: null as Error | null,
  retried: 0,
}));
/** What `useSearchParams` returns: the same object until the address changes, as with Next's router. */
const router = vi.hoisted(() => ({ params: new URLSearchParams() }));

vi.mock("react", async (real) => {
  const { hookRuntime } = await import("./helpers/hook-runtime");
  return {
    ...(await real<object>()),
    ...hookRuntime,
    // As in the built app: the address is read on the first render and then only when a subscribed event arrives.
    useSyncExternalStore(subscribe: (onChange: () => void) => () => void, snapshot: () => string) {
      const [value, setValue] = hookRuntime.useState(snapshot);
      hookRuntime.useEffect(() => subscribe(() => setValue(snapshot())), [subscribe]);
      return value;
    },
  };
});
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => router.params }));
vi.mock("@/components/currency-provider", async () => {
  const { formatMoney } = await import("@/lib/money");
  let shown = "USD";
  return {
    ClientCurrency: ({ currency, children }: { currency: string; children: ReactNode }) => {
      shown = currency;
      return children;
    },
    useMoney: () => (cents: number) => formatMoney(cents, shown as "USD"),
  };
});
vi.mock("@/lib/trpc", () => {
  const idle = { useQuery: () => ({ data: undefined, error: null, isLoading: false }) };
  return {
    trpc: {
      totals: {
        summary: {
          useQuery: (input: unknown, { enabled }: { enabled: boolean }) => {
            if (enabled) api.asked.push(input);
            const data = enabled ? api.answers.get(JSON.stringify(input)) : undefined;
            return { data, error: api.error, refetch: () => api.retried++ };
          },
        },
      },
      account: { me: idle },
      report: { annual: idle, email: { useMutation: () => ({}) } },
      expense: { list: idle },
      clients: { list: idle },
    },
  };
});

/** The browser at `url`. `goTo` changes the address without any event; `written` lists what the page itself wrote. */
function browser(url: string) {
  const written: [how: "push" | "replace", address: string][] = [];
  const win = Object.assign(new EventTarget(), {
    location: new URL(url, "https://app.test"),
    history: {
      pushState: (_state: unknown, _title: string, next: string | URL) => write("push", next),
      replaceState: (_state: unknown, _title: string, next: string | URL) => write("replace", next),
    },
  });
  function goTo(next: string | URL) {
    win.location = new URL(next, win.location);
    router.params = new URLSearchParams(win.location.search);
  }
  function write(how: "push" | "replace", next: string | URL) {
    goTo(next);
    written.push([how, `${win.location.pathname}${win.location.search}${win.location.hash}`]);
  }
  goTo(win.location);
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  return { goTo, written };
}

/** The page opened at `url`, with its switch's pressed choice. */
function open(url: string) {
  const at = browser(url);
  const view = mount(TotalsView, {});
  const page = screen(view);
  return { ...at, view, page, pressed: () => page.propsOf(SegmentedSwitch<TotalsTab>).value };
}

type World = ReturnType<typeof totalsWorld>;

/**
 * Draws the page, answers what it asked for from the real procedure and returns the text it then shows. `render` renders
 * the mounted component again: drawing alone renders only the components inside it.
 */
async function answered(
  w: World,
  userId: string,
  page: ReturnType<typeof screen>,
  render: () => unknown = () => undefined,
) {
  api.asked.length = 0;
  render();
  page.text();
  for (const input of api.asked) {
    api.answers.set(JSON.stringify(input), await w.callerFor(userId).totals.summary(input as Input));
  }
  render();
  return page.text();
}

/** u3, the account with nothing, with one client and project in `currency` and one entry on `date`. */
function addWork(w: World, { id, currency = "USD", date = "2026-10-07", minutes = 60, state = "confirmed" }: Work) {
  w.db.exec(
    `INSERT INTO clients (id, user_id, name, currency) VALUES ('c-${id}', 'u3', 'Client ${id}', '${currency}');
     INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable)
       VALUES ('p-${id}', 'u3', 'c-${id}', 'Project ${id}', 6000, 1);
     INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, created_at, updated_at)
       VALUES ('e-${id}', 'u3', 'p-${id}', '${date}', ${minutes}, '', '${state}',
               '${date}T10:00:00.000Z', '${date}T10:00:00.000Z');`,
  );
}
type Work = { id: string; currency?: string; date?: string; minutes?: number; state?: "confirmed" | "draft" };

const OFF_DAY = "2026-10-21";
const takeOff = (w: World) => w.db.exec(`INSERT INTO non_billable_days (user_id, date) VALUES ('u3', '${OFF_DAY}')`);

const EMPTY = "No hours to show for this month yet.";
const figures = (hours: string, earned: string, paid: string, unpaid: string) => [
  `Hours${hours}`,
  `Earned${earned}`,
  `Paid${paid}`,
  `Unpaid${unpaid}`,
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 15, 12));
  api.asked.length = 0;
  api.answers.clear();
  api.error = null;
  api.retried = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the figures of each period", () => {
  it.each([
    ["month", figures("5:40", "$436.67", "$150.00", "$200.00")],
    ["year", figures("6:40", "$536.67", "$150.00", "$200.00")],
    ["all", figures("10:00", "$736.67", "$350.00", "$200.00")],
  ])("%s: Hours, Earned, Paid and Unpaid", async (period, expected) => {
    const { page } = open(`/dashboard/report?period=${period}`);
    const text = await answered(totalsWorld(), "u1", page);
    for (const figure of expected) expect(text).toContain(figure);
    expect(text).toContain("Totals");
    expect(api.asked).toContainEqual({ period, today: "2026-10-01" });
  });
});

describe("the page's address", () => {
  it.each([
    ["", "month"],
    ["?period=year", "year"],
    ["?period=all", "all"],
    ["?period=tax", "tax"],
    ["?period=week", "month"],
    ["?year=2025", "tax"],
    ["#clients", "tax"],
    ["?period=month#clients", "month"],
  ])("/dashboard/report%s opens %s", (rest, tab) => {
    expect(open(`/dashboard/report${rest}`).pressed()).toBe(tab);
  });

  it("switching from a year's link keeps the period and drops the year", () => {
    const { page, view, written, pressed } = open("/dashboard/report?year=2025");
    expect(page.text()).toContain("Year summary · 2025");
    expect(written).toEqual([]);

    page.press("This year");
    view.rerender({});

    expect(written).toEqual([["push", "/dashboard/report?period=year"]]);
    expect(pressed()).toBe("year");
  });

  it("names an old section link Tax year", () => {
    const { written, pressed } = open("/dashboard/report#clients");
    expect(written).toEqual([["replace", "/dashboard/report?period=tax#clients"]]);
    expect(pressed()).toBe("tax");
  });

  it("opens This month after a menu press on an open tax year section, which sends no event", async () => {
    const { page, view, goTo, written, pressed } = open("/dashboard/report?period=tax#clients");
    expect(pressed()).toBe("tax");

    goTo("/dashboard/report");
    view.rerender({});

    expect(pressed()).toBe("month");
    expect(await answered(totalsWorld(), "u1", page)).toContain("Hours5:40");
    expect(written).toEqual([]);
  });
});

describe("a period without figures", () => {
  it("leads a new account to log time", async () => {
    const { page } = open("/dashboard/report");
    const text = await answered(totalsWorld(), "u3", page);
    expect(text).toContain(EMPTY);
    expect(page.link("Log time")).toBe("/dashboard/month");
    expect(text).not.toContain("Earned");
  });

  it("leads to the Inbox when the only time is a draft", async () => {
    const w = totalsWorld();
    addWork(w, { id: "d", minutes: 75, state: "draft" });
    const { page } = open("/dashboard/report");
    expect(await answered(w, "u3", page)).toContain(`${EMPTY} 1:15 is waiting in your Inbox.`);
    expect(page.link("1:15 is waiting in your Inbox")).toBe("/dashboard/inbox");
  });

  it("never claims that no time was logged when the approved time is on a non-billable day", async () => {
    const w = totalsWorld();
    takeOff(w);
    addWork(w, { id: "off", date: OFF_DAY });
    const { page } = open("/dashboard/report");
    const before = await answered(w, "u3", page);
    expect(before).toContain(EMPTY);
    expect(before).not.toContain("Inbox");

    addWork(w, { id: "d", minutes: 75, state: "draft" });
    const after = await answered(w, "u3", page);

    expect(after).toContain(`${EMPTY} 1:15 is waiting in your Inbox.`);
    for (const text of [before, after]) expect(text).not.toMatch(/No time logged|No approved time/);
  });

  it("shows a failed load with a retry, and no figure", () => {
    api.error = new Error("down");
    const { page } = open("/dashboard/report");
    expect(page.alerts()).toEqual(["Couldn't load the totals.Try again"]);
    expect(page.text()).not.toMatch(/Earned|0:00/);
    page.press("Try again");
    expect(api.retried).toBe(1);
  });

  it("shows a skeleton while loading, never 0:00", () => {
    const { page } = open("/dashboard/report");
    expect(page.skeletons()).toBe(1);
    expect(page.text()).not.toMatch(/Earned|0:00/);
  });
});

describe("clients billed in more than one currency", () => {
  const NOTE = "Showing the clients billed in USD.";

  /** This month's view on its own, so that it keeps the picked currency. */
  async function thisMonth(w: World) {
    browser("/dashboard/report");
    const props = { period: "month" as const };
    const view = mount(PeriodTotals, props);
    const page = screen(view);
    const show = () => answered(w, "u3", page, () => view.rerender(props));
    return { page, show, text: await show() };
  }

  async function pickEuro({ page, show }: Awaited<ReturnType<typeof thisMonth>>) {
    page.propsOf(CurrencySelect).onChange("EUR");
    const text = await show();
    expect(api.asked).toContainEqual({ period: "month", today: "2026-10-01", currency: "EUR" });
    return text;
  }

  it("shows the figures, the picker and the note, and then the other currency's figures", async () => {
    const w = totalsWorld();
    addWork(w, { id: "usd", minutes: 60 });
    addWork(w, { id: "eur", currency: "EUR", minutes: 30 });
    const month = await thisMonth(w);
    expect(month.text).toContain("Hours1:00");
    expect(month.text).toContain(NOTE);
    expect(month.page.propsOf(CurrencySelect).currencies).toEqual(["USD", "EUR"]);

    const euro = await pickEuro(month);

    expect(euro).toContain("Hours0:30");
    expect(euro).toContain("Earned€30.00");
  });

  it("keeps the picker beside the empty card when the account's currency has only non-billable days", async () => {
    const w = totalsWorld();
    takeOff(w);
    addWork(w, { id: "usd", date: OFF_DAY });
    addWork(w, { id: "eur", currency: "EUR", minutes: 30 });
    const month = await thisMonth(w);
    expect(month.text).toContain(EMPTY);
    expect(month.text).toContain(NOTE);
    expect(month.page.propsOf(CurrencySelect).currencies).toEqual(["USD", "EUR"]);

    expect(await pickEuro(month)).toContain("Hours0:30");
  });
});
