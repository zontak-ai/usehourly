import { createElement, type FunctionComponent } from "react";

import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createTRPCClient, TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClientsView } from "@/app/(main)/dashboard/clients/_components/clients-view";
import { MonthView } from "@/app/(main)/dashboard/month/_components/month-view";
import { PeriodTotals } from "@/app/(main)/dashboard/report/_components/period-totals";
import { TooltipProvider } from "@/components/ui/tooltip";
import { refreshFiguresLink } from "@/lib/figures-refresh";
import type { AppRouter } from "@/server/routers/_app";

import { sqliteWorld } from "./billed-world";
import { callToolOverHttp } from "./helpers/mcp-http-call";

/**
 * "This month" is one number (issue 1334): an agent's draft waits, and Time (the strip and the month card), Clients and
 * Totals are drawn from what the real procedures answer on a migrated SQLite, over a stand-in for the tRPC client.
 */
const api = vi.hoisted(() => ({
  /** What each query answers, by procedure; a query not named here is still loading. */
  answers: new Map<string, unknown>(),
}));

vi.mock("@/lib/trpc", () => {
  const procedure = (name: string) => ({
    useQuery: () => ({
      data: api.answers.get(name),
      error: null,
      isError: false,
      isLoading: false,
      isFetching: false,
      isPlaceholderData: false,
    }),
    useInfiniteQuery: () => ({ data: undefined, error: null }),
    useMutation: () => ({ isPending: false }),
  });
  const router = (name: string) => new Proxy({}, { get: (_, key) => procedure(`${name}.${String(key)}`) });
  return {
    trpc: new Proxy({}, { get: (_, key) => (key === "useUtils" ? () => ({}) : router(String(key))) }),
  };
});
vi.mock("@/lib/use-today", () => ({ useToday: () => "2026-12-15" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/dashboard/clients/c1",
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const DAY = "2026-12-15";
const MONTH = { from: "2026-12-01", to: "2026-12-31" };
/** December 2026 as the calendar shows it: whole weeks, Monday to Sunday. */
const GRID = { from: "2026-11-30", to: "2027-01-03" };

/**
 * Jo with a 3:15 draft that an agent logged today and, unless `confirmed` is 0, approved time of their own. The four
 * queries behind the figures are watched and cached for a minute, as in the provider.
 */
async function world({ confirmed }: { confirmed: number }) {
  const w = sqliteWorld();
  const { token } = await w.c.account.createApiToken({ name: "Claude", access: "write", expires: "never" });
  if (confirmed) await w.c.entry.create({ projectId: "p1", date: DAY, minutes: confirmed, note: "" });
  const args = { project: "p1", date: DAY, minutes: 195 };
  const logged = await callToolOverHttp(w.prisma, token, { tool: "log_time", args });
  const draftId = (logged.structuredContent as { logged: { id: string } }).logged.id;

  /** As the browser receives an answer: over the wire a date is text. */
  const overTheWire = <T>(data: T) => JSON.parse(JSON.stringify(data)) as T;
  const queryClient = new QueryClient();
  const stops: (() => void)[] = [];
  const watch = (name: string, input: object, ask: () => Promise<unknown>) => {
    const observer = new QueryObserver(queryClient, {
      queryKey: [name.split("."), { input, type: "query" }],
      queryFn: async () => {
        const data = overTheWire(await ask());
        api.answers.set(name, data);
        return data;
      },
      staleTime: 60_000,
    });
    stops.push(observer.subscribe(() => undefined));
  };
  watch("entry.list", GRID, () => w.c.entry.list(GRID));
  watch("timeStrip.month", { month: "2026-12" }, () => w.c.timeStrip.month({ month: "2026-12" }));
  watch("project.totals", MONTH, () => w.c.project.totals(MONTH));
  const totalsInput = { period: "month" as const, today: "2026-12-01" };
  watch("totals.summary", totalsInput, () => w.c.totals.summary(totalsInput));
  for (const [name, data] of [
    ["clients.list", await w.c.clients.list()],
    ["invoice.unbilled", await w.c.invoice.unbilled({ today: DAY })],
    ["pace.usualDay", await w.c.pace.usualDay({ before: DAY })],
    ["entry.hasAny", await w.c.entry.hasAny()],
  ] as const) {
    api.answers.set(name, overTheWire(data));
  }
  await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));

  /** Stands in for HTTP: hands the approval to the server's procedure. */
  const server: TRPCLink<AppRouter> =
    () =>
    ({ op }) =>
      observable((observer) => {
        w.c.entry.approveDraft(op.input as Parameters<typeof w.c.entry.approveDraft>[0]).then(
          (data) => {
            observer.next({ result: { type: "data", data } });
            observer.complete();
          },
          (err) => observer.error(TRPCClientError.from(err)),
        );
      });
  const client = createTRPCClient<AppRouter>({ links: [refreshFiguresLink(queryClient), server] });
  return {
    figures: () => figures(queryClient),
    async approve() {
      await client.entry.approveDraft.mutate(await w.versionShown(draftId));
      // The month card's entries: the Inbox page refreshes them itself (inbox-page-journey.test.ts).
      await queryClient.invalidateQueries({ queryKey: [["entry", "list"]] });
    },
    close() {
      for (const stop of stops) stop();
      queryClient.clear();
    },
  };
}

/** The text between the tags of React's own output, to read what a person sees. It does not sanitize anything. */
const words = (html: string) => html.split(/<[^>]*>/).join("");

/** One part of a page: what `pattern` finds in it, as text, and where its "waiting" link leads. */
function part(html: string, pattern: RegExp) {
  const found = pattern.exec(html)?.[0];
  if (!found) throw new Error(`no part matches ${pattern}`);
  const link = /<a\b[^>]*href="([^"]*)"[^>]*>(?:(?!<\/a>)[\s\S])*waiting<\/a>/.exec(found);
  return { words: words(found), waitingHref: link?.[1] };
}

/** The four places that name this month's hours, and the client's row in the list. */
function figures(queryClient: QueryClient) {
  // The app's root provides the query cache and the tooltips that the pages need.
  const draw = <Props extends object>(component: FunctionComponent<Props>, props: Props) =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(TooltipProvider, null, createElement(component, props)),
      ),
    );
  const time = draw(MonthView, {});
  const clients = draw(ClientsView, {});
  const totals = draw(PeriodTotals, { period: "month" });
  return {
    strip: part(time, /<section aria-label="Month totals"[\s\S]*?<\/section>/),
    card: part(time, /<section aria-label="This month"[\s\S]*?<\/section>/),
    client: part(clients, /<dl[^>]*data-testid="client-figures"[\s\S]*?<\/dl>/),
    row: part(clients, /<ul[^>]*data-testid="clients-group-[\s\S]*?<\/ul>/),
    totals: () => part(totals, /<section aria-label="Totals for this month"[\s\S]*?<\/section>/),
    totalsPage: words(totals),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 12));
  api.answers.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("this month's hours on Time, Clients and Totals", () => {
  it("#1334: are the approved time, with the draft beside each, and rise together when it is approved", async () => {
    const w = await world({ confirmed: 226 });

    const before = w.figures();
    expect(before.strip.words).toContain("This month 3:46+ 3:15 waiting");
    expect(before.card.words).toContain("3 h 46 of ");
    expect(before.client.words).toContain("This month3:46+ 3:15 waiting");
    expect(before.totals().words).toContain("Hours3:46+ 3:15 waiting");
    for (const place of [before.strip, before.card, before.client, before.totals()]) {
      expect(place.words).toContain("+ 3:15 waiting");
      expect(place.waitingHref).toBe("/dashboard/inbox");
    }

    await w.approve();

    await vi.waitFor(() => {
      const after = w.figures();
      expect(after.strip.words).toContain("This month 7:01");
      expect(after.card.words).toContain("7 h 01 of ");
      expect(after.client.words).toContain("This month7:01");
      expect(after.totals().words).toContain("Hours7:01");
      for (const place of [after.strip, after.card, after.client, after.row, after.totals()]) {
        expect(place.words).not.toContain("waiting");
      }
    });
    w.close();
  });

  it("with only drafts in the month, never say that no time was logged", async () => {
    const w = await world({ confirmed: 0 });

    const page = w.figures();

    expect(page.strip.words).toContain("This month 0:00+ 3:15 waiting");
    expect(page.card.words).toContain("No approved time this month yet.");
    expect(page.card.words).not.toContain("No time logged");
    expect(page.card.waitingHref).toBe("/dashboard/inbox");
    expect(page.row.words).toContain("Acme0:00 this month+ 3:15 waiting");
    expect(page.row.waitingHref).toBe("/dashboard/inbox");
    expect(page.totalsPage).toContain("3:15 is waiting in your Inbox");
    w.close();
  });
});
