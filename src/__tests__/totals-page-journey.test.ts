import type { ReactNode } from "react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClientLines } from "@/app/(main)/dashboard/report/_components/client-lines";
import { CurrencySelect } from "@/app/(main)/dashboard/report/_components/currency-choice";
import { PeriodTotals } from "@/app/(main)/dashboard/report/_components/period-totals";
import { ReportView } from "@/app/(main)/dashboard/report/_components/report-view";
import { TotalsView } from "@/app/(main)/dashboard/report/_components/totals-view";
import { PeriodStepper } from "@/components/period-stepper";
import { SegmentedSwitch } from "@/components/segmented-switch";
import { SharePanel } from "@/components/share-export-menu";
import { formatDuration } from "@/lib/duration";
import { formatMoney } from "@/lib/money";
import type { TotalsTab } from "@/lib/totals-address";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";
import { totalsWorld } from "./helpers/totals-world";

/**
 * The Totals page (issues 828 and 829): which view an address opens, what each period shows, what it says without
 * figures, the client lines with their projects, and the Export link (issue 1343). The page runs on the small stand-in
 * for React's hooks, over a stand-in for the browser's address and for the tRPC client; `totals.summary` and
 * `totals.clientProjects` themselves are the real procedures on a migrated SQLite, asked with the input the page asked
 * for.
 */

type Input = { period: "month" | "year" | "all"; today: string; currency?: "EUR" | "USD" };
type ProjectsInput = Input & { clientId: string };

const api = vi.hoisted(() => ({
  asked: [] as unknown[],
  answers: new Map<string, unknown>(),
  error: null as Error | null,
  retried: 0,
  projectsAsked: [] as unknown[],
  projectsError: null as Error | null,
  projectsRetried: 0,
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
// The export form is not drawn: these tests read what it is handed. e2e/totals-periods.spec.ts proves it and its file.
vi.mock("@/components/range-export", () => ({ RangeExport: () => null }));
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
        clientProjects: {
          useQuery: (input: unknown) => {
            api.projectsAsked.push(input);
            const data = api.answers.get(JSON.stringify(input));
            return { data, error: api.projectsError, refetch: () => api.projectsRetried++ };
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
  api.projectsAsked.length = 0;
  api.projectsError = null;
  api.projectsRetried = 0;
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

  it.each([
    ["month", ", for this month's work"],
    ["year", ""],
    ["all", ""],
  ])("#1340: %s says which work Paid and Unpaid count", async (period, scope) => {
    const { page } = open(`/dashboard/report?period=${period}`);
    const text = await answered(totalsWorld(), "u1", page);
    expect(text).toContain(`On invoices marked paid${scope}`);
    expect(text).toContain(`On invoices not paid yet${scope}`);
    expect(text.split("for this month's work")).toHaveLength(scope ? 3 : 1);
  });

  it("counts approved time in Hours and names the drafts beside it, leading to the Inbox", async () => {
    const w = totalsWorld();
    addWork(w, { id: "usd", minutes: 60 });
    addWork(w, { id: "d", minutes: 75, state: "draft" });
    const { page } = open("/dashboard/report");

    const text = await answered(w, "u3", page);

    expect(text).toContain("Hours1:00+ 1:15 waiting");
    expect(page.link("+ 1:15 waiting")).toBe("/dashboard/inbox");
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

describe("the Tax year stepper (issue 1332)", () => {
  const BACK = "Back to 2026";

  /** The Tax year view on its own, so that it keeps the year it was stepped to. */
  function taxYear() {
    browser("/dashboard/report?period=tax");
    const page = screen(mount(ReportView, {}));
    return { page, shownYear: () => page.propsOf(PeriodStepper).label };
  }

  it('shows the year, and "This year" names only the period', () => {
    const { page } = open("/dashboard/report?period=tax");
    expect(page.text().split("This year")).toHaveLength(2);
    expect(taxYear().shownYear()).toBe(2026);
  });

  it("steps back and returns to the current year", () => {
    const { page, shownYear } = taxYear();
    expect(page.text()).not.toContain("Back to");

    page.press("Previous year");
    expect(page.text()).toContain("Year summary · 2025");
    expect(shownYear()).toBe(2025);

    page.press(BACK);
    expect(page.text()).toContain("Year summary · 2026");
    expect(shownYear()).toBe(2026);
    expect(page.text()).not.toContain("Back to");
  });

  it("offers the way back after a step forward too", () => {
    const { page, shownYear } = taxYear();
    page.press("Next year");
    expect(shownYear()).toBe(2027);
    page.press(BACK);
    expect(shownYear()).toBe(2026);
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

describe("the Export link (issue 1343)", () => {
  /** One period's view on its own, so that it keeps whether the form is open. */
  function totalsOf(period: "month" | "year" | "all") {
    browser("/dashboard/report");
    const view = mount(PeriodTotals, { period });
    return { page: screen(view), render: () => view.rerender({ period }) };
  }

  /** What the open export form is handed. */
  const form = (page: ReturnType<typeof screen>) => page.propsOf(SharePanel);
  const NO_FORM = "No SharePanel is shown";

  it("This month hands the form the whole month, also a short one", () => {
    vi.setSystemTime(new Date(2026, 1, 10, 12));
    const { page } = totalsOf("month");
    expect(() => form(page)).toThrow(NO_FORM);

    page.press("Export");

    expect(form(page)).toMatchObject({
      panel: "range",
      projectId: "",
      defaultFrom: "2026-02-01",
      defaultTo: "2026-02-28",
    });
  });

  it("This year hands the form January 1 to December 31, and a second press closes it", () => {
    const { page } = totalsOf("year");

    page.press("Export");
    expect(form(page)).toMatchObject({ defaultFrom: "2026-01-01", defaultTo: "2026-12-31" });

    page.press("Export");
    expect(() => form(page)).toThrow(NO_FORM);
  });

  it("the form closes itself", () => {
    const { page } = totalsOf("month");
    page.press("Export");

    form(page).onClose();

    expect(() => form(page)).toThrow(NO_FORM);
  });

  it("is there beside the empty card", async () => {
    const { page, render } = totalsOf("month");
    expect(await answered(totalsWorld(), "u3", page, render)).toContain(EMPTY);

    page.press("Export");

    expect(form(page)).toMatchObject({ defaultFrom: "2026-10-01", defaultTo: "2026-10-31" });
  });

  it("is there after a failed load of the totals", () => {
    api.error = new Error("down");
    const { page } = totalsOf("month");
    expect(page.alerts()).toHaveLength(1);

    page.press("Export");

    expect(form(page)).toMatchObject({ defaultFrom: "2026-10-01", defaultTo: "2026-10-31" });
  });

  it("on All time leads to Account's Download everything", () => {
    const { page } = totalsOf("all");
    expect(page.link("Export")).toBe("/dashboard/account#data");
  });

  it("is not on Tax year, which keeps its Export Excel", () => {
    const { page } = open("/dashboard/report?period=tax");
    expect(page.text()).toContain("Export Excel");
    expect(page.link("Export")).toBeUndefined();
    expect(() => page.press("Export")).toThrow('No enabled button "Export"');
  });
});

describe("the client lines", () => {
  type Period = Input["period"];
  type Amounts = [earned: string, paid: string, unpaid: string, notInvoiced: string];

  /** A line's text as drawn, which is also its button's name. */
  const line = (name: string, hours: string, [earned, paid, unpaid, notInvoiced]: Amounts) =>
    `${name},${hours}hours,${earned}earned,${paid} paid, ${unpaid} unpaid, ${notInvoiced} not invoiced`;
  const LINE_FIGURES = /(\d+:\d\d)hours,(\$[\d,.]+)earned,(\$[\d,.]+) paid, (\$[\d,.]+) unpaid, /g;

  const NOTHING: Amounts = ["$0.00", "$0.00", "$0.00", "$0.00"];
  const BIRCH_SHORT = line("Birch", "0:45", ["$45.00", "$0.00", "$0.00", "$45.00"]);
  const ACME_YEAR = line("Acme", "5:55", ["$491.67", "$150.00", "$200.00", "$141.67"]);

  /** u1's page for `period`: its text, and the client lines mounted on their own so that they keep what is opened. */
  async function clientLinesOf(w: World, period: Period) {
    browser("/dashboard/report");
    const view = mount(PeriodTotals, { period });
    const page = screen(view);
    const text = await answered(w, "u1", page, () => view.rerender({ period }));
    return { text, card: screen(mount(ClientLines, page.propsOf(ClientLines))) };
  }

  /** Answers what the opened lines ask for from the real procedure, and returns the card's text. */
  async function withProjects(w: World, card: ReturnType<typeof screen>, userId = "u1") {
    api.projectsAsked.length = 0;
    card.text();
    for (const input of api.projectsAsked) {
      api.answers.set(JSON.stringify(input), await w.callerFor(userId).totals.clientProjects(input as ProjectsInput));
    }
    return card.text();
  }

  it.each([
    ["month", line("Acme", "4:55", ["$391.67", "$150.00", "$200.00", "$41.67"]) + BIRCH_SHORT],
    ["year", ACME_YEAR + BIRCH_SHORT],
    ["all", ACME_YEAR + line("Birch", "4:05", ["$245.00", "$200.00", "$0.00", "$45.00"])],
  ] as const)("%s: one line per client, biggest earner first", async (period, lines) => {
    const { card } = await clientLinesOf(totalsWorld(), period);
    expect(card.text()).toContain(`ClientsPaidUnpaidNot invoiced${lines}`);
  });

  it.each([
    ["month", ["5:40", "$436.67", "$150.00", "$200.00"]],
    ["year", ["6:40", "$536.67", "$150.00", "$200.00"]],
    ["all", ["10:00", "$736.67", "$350.00", "$200.00"]],
  ] as const)("%s: the lines add up to the four figures above them", async (period, [hours, earned, paid, unpaid]) => {
    const { text, card } = await clientLinesOf(totalsWorld(), period);
    for (const figure of figures(hours, earned, paid, unpaid)) expect(text).toContain(figure);

    const lines = [...card.text().matchAll(LINE_FIGURES)];
    const sum = (column: number, read: (shown: string) => number) =>
      lines.reduce((total, found) => total + read(found[column] ?? ""), 0);
    const minutes = (shown: string) => Number(shown.split(":")[0]) * 60 + Number(shown.split(":")[1]);
    const cents = (shown: string) => Math.round(Number(shown.replace(/[$,]/g, "")) * 100);
    expect(lines).toHaveLength(2);
    expect(formatDuration(sum(1, minutes))).toBe(hours);
    expect([2, 3, 4].map((column) => formatMoney(sum(column, cents), "USD"))).toEqual([earned, paid, unpaid]);
  });

  it("asks for a client's projects only on a press, and a second press removes them", async () => {
    const w = totalsWorld();
    const { card } = await clientLinesOf(w, "year");
    card.text();
    expect(api.projectsAsked).toEqual([]);

    card.press(ACME_YEAR);
    const opened = await withProjects(w, card);

    expect(api.projectsAsked).toContainEqual({ period: "year", today: "2026-10-01", currency: "USD", clientId: "c1" });
    expect(opened).toContain(
      ACME_YEAR +
        line("Website", "4:55", ["$491.67", "$150.00", "$200.00", "$141.67"]) +
        line("Support", "1:00", NOTHING) +
        BIRCH_SHORT,
    );

    card.press(ACME_YEAR);
    expect(card.text()).toContain(ACME_YEAR + BIRCH_SHORT);
    expect(card.text()).not.toContain("Website");
  });

  it("asks for the projects in the picked currency", async () => {
    const w = totalsWorld();
    addWork(w, { id: "usd", minutes: 60 });
    addWork(w, { id: "eur", currency: "EUR", minutes: 30 });
    browser("/dashboard/report");
    const props = { period: "month" as const };
    const view = mount(PeriodTotals, props);
    const page = screen(view);
    const show = () => answered(w, "u3", page, () => view.rerender(props));
    await show();
    page.propsOf(CurrencySelect).onChange("EUR");
    await show();
    const card = screen(mount(ClientLines, page.propsOf(ClientLines)));

    card.press(line("Client eur", "0:30", ["€30.00", "€0.00", "€0.00", "€30.00"]));
    const opened = await withProjects(w, card, "u3");

    expect(api.projectsAsked).toContainEqual({
      period: "month",
      today: "2026-10-01",
      currency: "EUR",
      clientId: "c-eur",
    });
    expect(opened).toContain(line("Project eur", "0:30", ["€30.00", "€0.00", "€0.00", "€30.00"]));
  });

  it("shows a skeleton while the projects load, then a failed load with a retry, and keeps the lines", async () => {
    const { card } = await clientLinesOf(totalsWorld(), "year");
    const closed = card.text();

    card.press(ACME_YEAR);
    expect(card.skeletons()).toBe(1);
    expect(card.text()).toBe(closed);

    api.projectsError = new Error("down");
    expect(card.alerts()).toEqual(["Couldn't load the projects.Try again"]);
    expect(card.skeletons()).toBe(0);
    card.press("Try again");
    expect(api.projectsRetried).toBe(1);
    expect(card.text()).toContain(ACME_YEAR);
    expect(card.text()).toContain(BIRCH_SHORT);
  });

  it("says so when the opened client's time is gone by then", async () => {
    const w = totalsWorld();
    const { card } = await clientLinesOf(w, "year");
    w.db.exec("DELETE FROM time_entries WHERE project_id IN ('p1', 'p3')");

    card.press(ACME_YEAR);

    expect(await withProjects(w, card)).toContain("No hours to show for this client.");
  });

  it("are not shown beside the empty card, while loading or after a failed load", async () => {
    const none = "No ClientLines is shown";
    const empty = open("/dashboard/report");
    expect(await answered(totalsWorld(), "u3", empty.page)).toContain(EMPTY);
    expect(() => empty.page.propsOf(ClientLines)).toThrow(none);

    api.answers.clear();
    const loading = open("/dashboard/report");
    expect(loading.page.skeletons()).toBe(1);
    expect(() => loading.page.propsOf(ClientLines)).toThrow(none);

    api.error = new Error("down");
    const failed = open("/dashboard/report");
    expect(failed.page.alerts()).toHaveLength(1);
    expect(() => failed.page.propsOf(ClientLines)).toThrow(none);
  });
});
