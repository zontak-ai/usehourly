import { createElement } from "react";

import { QueryClient, type QueryKey, type QueryObserverOptions } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InvoiceDetail } from "@/app/(main)/dashboard/invoices/_components/invoice-detail";
import { InvoiceListPane } from "@/app/(main)/dashboard/invoices/_components/invoice-list-pane";
import { InvoicesView } from "@/app/(main)/dashboard/invoices/_components/invoices-view";
import type { InvoiceTab } from "@/lib/invoice-list";

import { sqliteWorld } from "./billed-world";
import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * The open invoice after its payment changes (issue 1374): the header and "What your client sees" show the new state
 * without a reload. The real page and pane run over a real QueryClient and the real procedures, because the fault is in
 * what the QueryClient refetches: a switched-off query is not.
 */
const api = vi.hoisted(() => ({
  queries: undefined as unknown as QueryClient,
  call: (() => Promise.reject(new Error("no server"))) as (name: string, input: unknown) => Promise<unknown>,
  asked: [] as string[],
}));
/** What `useSearchParams` returns: the same object until the address changes, as with Next's router. */
const router = vi.hoisted(() => ({ params: new URLSearchParams() }));

vi.mock("react", async (real) => {
  const { hookRuntime } = await import("./helpers/hook-runtime");
  return { ...(await real<object>()), ...hookRuntime, useDeferredValue: <T>(value: T) => value };
});
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => router.params,
  usePathname: () => window.location.pathname,
}));
vi.mock("@/components/currency-provider", () => ({ useAccountCurrency: () => "USD" }));
// Radix menus and tooltips cannot run on the hook stand-in, and these tests press neither.
vi.mock("@/components/more-menu", () => ({ MoreMenu: () => null }));
vi.mock("@/components/icon-action", () => ({ IconAction: () => null }));
vi.mock("@/lib/trpc", async () => {
  const { InfiniteQueryObserver, notifyManager, QueryObserver, skipToken } = await import("@tanstack/react-query");
  const { hookRuntime } = await import("./helpers/hook-runtime");
  type Watched<Options> = {
    setOptions: (options: Options) => void;
    subscribe: (listener: () => void) => () => void;
  };

  /** One observer for the life of the component, which draws again when the observer reports a change. */
  function useObserver<Options, Observer extends Watched<Options>>(options: Options, create: () => Observer) {
    const [, setDraws] = hookRuntime.useState(0);
    const held = hookRuntime.useRef<Observer | null>(null);
    held.current ??= create();
    const observer = held.current;
    observer.setOptions(options);
    // Deferred as React Query's own hooks do it: a report during `setOptions` must not draw in the middle of a draw.
    hookRuntime.useEffect(
      () => observer.subscribe(notifyManager.batchCalls(() => setDraws((draws) => draws + 1))),
      [observer],
    );
    return observer;
  }

  // `staleTime` as in the app's provider.
  const optionsFor = (name: string, input: unknown) => ({
    queryKey: [name, input ?? null] as QueryKey,
    queryFn: () => api.call(name, input),
    staleTime: 60_000,
  });

  const procedure = (name: string) => ({
    useQuery(input?: unknown, extra?: { enabled?: boolean }) {
      const options: QueryObserverOptions = { ...optionsFor(name, input), ...extra };
      return useObserver(options, () => new QueryObserver(api.queries, options)).getCurrentResult();
    },
    useInfiniteQuery(input: unknown, extra: object) {
      const options = {
        ...optionsFor(name, input),
        ...extra,
        enabled: input !== skipToken,
        initialPageParam: undefined as unknown,
        getNextPageParam: (page: { nextCursor: unknown }) => page.nextCursor ?? undefined,
        queryFn: ({ pageParam }: { pageParam: unknown }) =>
          api.call(name, { ...(input as object), cursor: pageParam }) as Promise<{ nextCursor: unknown }>,
      };
      return useObserver(options, () => new InfiniteQueryObserver(api.queries, options)).getCurrentResult();
    },
    useMutation: () => ({ isPending: false, mutateAsync: (input: unknown) => api.call(name, input) }),
    invalidate: (input?: unknown) =>
      api.queries.invalidateQueries({ queryKey: input === undefined ? [name] : [name, input] }),
    setData: (input: unknown, update: (cached: unknown) => unknown) =>
      api.queries.setQueryData([name, input ?? null], update),
    fetch: (input: unknown) => api.queries.fetchQuery(optionsFor(name, input)),
  });
  const routers = (path: string[]): object =>
    new Proxy(
      {},
      {
        get: (_, key) => (path.length ? procedure(`${path[0]}.${String(key)}`) : routers([String(key)])),
      },
    );
  const utils = routers([]);
  return {
    trpc: new Proxy({}, { get: (_, key) => (key === "useUtils" ? () => utils : routers([String(key)])) }),
  };
});

const TODAY = "2026-12-15";
const EARLIER = "2026-12-10";

/** Jo with two invoices that can be opened. `newest` tops every list. */
async function world() {
  const w = sqliteWorld();
  // The world's own invoice has an empty snapshot, which a list cannot read.
  w.db.exec("DELETE FROM time_entries WHERE id = 'e2'; DELETE FROM invoices WHERE id = 'inv1';");
  async function issue(number: string, day: string) {
    await w.c.entry.create({ projectId: "p1", date: day, minutes: 60, note: "" });
    const request = { clientId: "c1", from: day, to: day, number, issueDate: day, dueDate: "2026-12-31" };
    return (await w.c.invoice.create(request)).id;
  }
  const older = await issue("INV-2026-101", "2026-11-15");
  const newest = await issue("INV-2026-102", "2026-12-01");

  const caller = w.c as unknown as Record<string, Record<string, (input: unknown) => Promise<unknown>>>;
  /** Questions asked in the same turn are answered together, as by the page's one batched request. */
  let batch: Promise<unknown>[] = [];
  let answered: Promise<unknown> | null = null;
  api.call = async (name, input) => {
    api.asked.push(name);
    const [routerName, procedureName] = name.split(".");
    const answer = caller[routerName][procedureName](input);
    batch.push(answer);
    answered ??= new Promise((resolve) => setTimeout(resolve)).then(() => {
      const together = batch;
      batch = [];
      answered = null;
      return Promise.allSettled(together);
    });
    await answered;
    // As the browser receives it: over the wire a date is text.
    return JSON.parse(JSON.stringify(await answer));
  };
  return { ...w, older, newest };
}

/** The browser at `url`, with the address the page writes into its history. */
function browser(url: string) {
  const win = Object.assign(new EventTarget(), {
    location: new URL(url, "https://app.test"),
    innerWidth: 1200,
    history: { pushState: (_state: unknown, _title: string, next: string) => goTo(next) },
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
  });
  function goTo(next: string | URL) {
    win.location = new URL(next, win.location);
    router.params = new URLSearchParams(win.location.search);
  }
  goTo(win.location);
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
}

const idle = () => vi.waitFor(() => expect(api.queries.isFetching()).toBe(0));

/** Unmounts each opened page after its test, so that a late answer draws nothing. */
const opened: (() => void)[] = [];

/** The page opened at `url`, never mounted again. */
function open(url: string) {
  browser(url);
  const view = mount(InvoicesView, {});
  opened.push(view.unmount);
  const page = screen(view);
  const list = () => page.propsOf(InvoiceListPane);
  /** The open invoice as drawn: its header, its buttons and the client's copy. */
  const invoice = () => screen({ value: createElement(InvoiceDetail, page.propsOf(InvoiceDetail)) }).text();
  const listed = () => list().page.items.map((row) => row.id);
  return {
    invoice,
    listed,
    async chooseTab(tab: InvoiceTab) {
      (await vi.waitFor(list)).onTab(tab);
      await idle();
      await vi.waitFor(() => expect(list().isStandIn).toBe(false));
    },
    /** Picks a row, then draws the page again, as Next does after the address changes. */
    async pick(id: string, number: string) {
      await vi.waitFor(() => expect(listed()).toContain(id));
      list().onOpen(id);
      view.rerender({});
      expect(window.location.pathname).toBe(`/dashboard/invoices/${id}`);
      await vi.waitFor(() => expect(invoice()).toContain(`Invoice ${number}`));
    },
    async savePaid(date: string | null) {
      expect(await page.propsOf(InvoiceDetail).onSavePaid(date)).toBe(true);
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00`));
  api.queries = new QueryClient();
  api.asked = [];
});

afterEach(() => {
  for (const unmount of opened.splice(0)) unmount();
  api.queries.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the newest invoice, opened from a tab", () => {
  it.each(["waiting", "all"] as const)("shows as paid once marked paid from the %s tab", async (tab) => {
    const w = await world();
    const page = open("/dashboard/invoices");
    await page.chooseTab(tab);
    await page.pick(w.newest, "INV-2026-102");
    expect(page.invoice()).toContain("Due in 16 days");
    expect(page.invoice()).not.toContain("Paid");

    await page.savePaid(TODAY);
    await vi.waitFor(() => {
      expect(page.listed().includes(w.newest)).toBe(tab === "all");
      expect(page.invoice()).toContain("Paid Dec 15");
      expect(page.invoice()).toMatch(/Paid on [^.]*Dec 15/);
    });
    expect(page.invoice()).not.toContain("Mark paid");
  });

  it("shows as unpaid once marked unpaid from the Paid tab", async () => {
    const w = await world();
    await w.c.invoice.markPaid({ id: w.newest, paidDate: EARLIER });
    const page = open("/dashboard/invoices");
    await page.chooseTab("paid");
    await page.pick(w.newest, "INV-2026-102");
    expect(page.invoice()).toContain("Paid Dec 10");
    expect(page.invoice()).toMatch(/Paid on [^.]*Dec 10/);

    await page.savePaid(null);
    await vi.waitFor(() => {
      expect(page.listed()).not.toContain(w.newest);
      expect(page.invoice()).toContain("Due in 16 days");
      expect(page.invoice()).not.toContain("Paid");
    });
    expect(page.invoice()).toContain("Mark paid");
  });

  it("shows another paid date in the client's copy", async () => {
    const w = await world();
    await w.c.invoice.markPaid({ id: w.newest, paidDate: EARLIER });
    const page = open("/dashboard/invoices");
    await page.chooseTab("paid");
    await page.pick(w.newest, "INV-2026-102");

    await page.savePaid(TODAY);
    await vi.waitFor(() => {
      expect(page.invoice()).toMatch(/Paid on [^.]*Dec 15/);
      expect(page.invoice()).toContain("Paid Dec 15"); // the header, from the list's row
      expect(page.invoice()).not.toContain("Dec 10");
    });
  });
});

describe("an older invoice", () => {
  it("shows as paid and leaves the cached copy of the newest one as it was", async () => {
    const w = await world();
    const page = open("/dashboard/invoices");
    await page.pick(w.older, "INV-2026-101");

    await page.savePaid(TODAY);
    await vi.waitFor(() => expect(page.invoice()).toMatch(/Paid on [^.]*Dec 15/));
    expect(api.queries.getQueryData(["invoice.latest", null])).toMatchObject({ id: w.newest, paidDate: null });
  });
});

describe("the first load", () => {
  const timesAsked = (name: string) => api.asked.filter((asked) => asked === name).length;

  it("of the list asks for the newest invoice, never by id", async () => {
    await world();
    const page = open("/dashboard/invoices");
    await vi.waitFor(() => expect(page.invoice()).toContain("Invoice INV-2026-102"));
    await idle();
    expect([timesAsked("invoice.latest"), timesAsked("invoice.get")]).toEqual([1, 0]);
  });

  it("of an invoice's address asks by id, never for the newest", async () => {
    const w = await world();
    const page = open(`/dashboard/invoices/${w.newest}`);
    await vi.waitFor(() => expect(page.invoice()).toContain("Invoice INV-2026-102"));
    await idle();
    expect([timesAsked("invoice.latest"), timesAsked("invoice.get")]).toEqual([0, 1]);
  });
});
