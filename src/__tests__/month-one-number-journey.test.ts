import { createElement, type FunctionComponent } from "react";

import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createTRPCClient, TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientRow } from "@/app/(main)/dashboard/clients/_components/client-types";
import { ClientsView } from "@/app/(main)/dashboard/clients/_components/clients-view";
import { ProfileTime } from "@/app/(main)/dashboard/clients/_components/profile-activity";
import { MonthView } from "@/app/(main)/dashboard/month/_components/month-view";
import { PeriodTotals } from "@/app/(main)/dashboard/report/_components/period-totals";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProjectGroups } from "@/components/work-filter";
import { refreshFiguresLink } from "@/lib/figures-refresh";
import type { SheetEntry } from "@/lib/timesheet";
import { groupByProject, orderByProject } from "@/lib/work-items";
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
  /** The day the browser is on, the query of the page's address, and the queries that failed, by procedure. */
  today: "2026-12-15",
  address: "",
  errors: new Map<string, Error>(),
}));

vi.mock("@/lib/trpc", () => {
  const procedure = (name: string) => ({
    useQuery: () => ({
      data: api.answers.get(name),
      error: api.errors.get(name) ?? null,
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
vi.mock("@/lib/use-today", () => ({ useToday: () => api.today }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(api.address),
  usePathname: () => "/dashboard/clients/c1",
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

const DAY = "2026-12-15";
const MONTH = { from: "2026-12-01", to: "2026-12-31" };
/** December 2026 as the calendar shows it: whole weeks, Monday to Sunday. */
const GRID = { from: "2026-11-30", to: "2027-01-03" };

/**
 * Jo with a 3:15 draft that an agent logged today and, unless `confirmed` is 0, approved time of their own. `idleClient`
 * names one more client without any time. The four queries behind the figures are watched and cached for a minute, as in
 * the provider.
 */
async function world({ confirmed, idleClient }: { confirmed: number; idleClient?: string }) {
  const w = sqliteWorld();
  if (idleClient) await w.c.clients.create({ name: idleClient });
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
    draw: <Props extends object>(component: FunctionComponent<Props>, props: Props) =>
      draw(queryClient, component, props),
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

/** A component's markup inside what the app's root provides: the query cache and the tooltips. */
function draw<Props extends object>(queryClient: QueryClient, component: FunctionComponent<Props>, props: Props) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(TooltipProvider, null, createElement(component, props)),
    ),
  );
}

/** The four places that name this month's hours, the client's row in the list and the project's row in the profile. */
function figures(queryClient: QueryClient) {
  const time = draw(queryClient, MonthView, {});
  const clients = draw(queryClient, ClientsView, {});
  const totals = draw(queryClient, PeriodTotals, { period: "month" });
  return {
    strip: part(time, /<section aria-label="Month totals"[\s\S]*?<\/section>/),
    card: part(time, /<section aria-label="This month"[\s\S]*?<\/section>/),
    client: part(clients, /<dl[^>]*data-testid="client-figures"[\s\S]*?<\/dl>/),
    row: part(clients, /<ul[^>]*data-testid="clients-group-[\s\S]*?<\/ul>/),
    // The list item of the profile's Projects tab that holds the project's Edit button.
    projectRow: () => part(clients, /<li\b(?:(?!<\/li>)[\s\S])*aria-label="Edit Website"[\s\S]*?<\/li>/),
    totals: () => part(totals, /<section aria-label="Totals for this month"[\s\S]*?<\/section>/),
    totalsPage: words(totals),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 15, 12));
  api.answers.clear();
  api.errors.clear();
  Object.assign(api, { today: "2026-12-15", address: "" });
});
afterEach(() => {
  vi.useRealTimers();
});

/** What names the shown month on Time: the strip, and the card under the calendar, found by its region name. */
function monthNames(html: string, name: string) {
  const card = new RegExp(`<section aria-label="${name}"[\\s\\S]*?</section>`).exec(html)?.[0];
  if (!card) throw new Error(`no card named ${name}`);
  return {
    strip: part(html, /<section aria-label="Month totals"[\s\S]*?<\/section>/).words,
    card: words(card),
    heading: /<h2[^>]*>([^<]*)<\/h2>/.exec(card)?.[1],
    bar: /role="progressbar" aria-label="([^"]*)"/.exec(card)?.[1],
  };
}

/** From here on the browser is on January 2, 2027. */
function enterJanuary() {
  vi.setSystemTime(new Date(2027, 0, 2, 12));
  api.today = "2027-01-02";
}

describe("the shown month's name on Time (issue 1451)", () => {
  it("#1451: is December 2026 for that month seen from January, and This month for January", async () => {
    const w = await world({ confirmed: 226 });
    enterJanuary();

    api.address = "month=2026-12";
    const december = monthNames(w.draw(MonthView, {}), "December 2026");
    expect(december.strip).toContain("December 2026 3:46");
    expect(december.heading).toBe("December 2026");
    expect(december.bar).toBe("Hours in December 2026");
    expect(december.strip).not.toContain("This month");
    expect(december.card).not.toContain("This month");

    api.address = "";
    const january = monthNames(w.draw(MonthView, {}), "This month");
    expect(january.strip).toContain("This month ");
    expect(january.heading).toBe("This month");
    expect(january.bar).toBe("Hours this month");
    w.close();
  });

  it("has no year for another month of this year", async () => {
    const w = await world({ confirmed: 226 });
    api.address = "month=2026-11";

    const november = monthNames(w.draw(MonthView, {}), "November");

    expect(november.strip).toMatch(/^November \d/);
    expect(november.heading).toBe("November");
    w.close();
  });

  it("stands in the card's lines for a month without approved time", async () => {
    const w = await world({ confirmed: 0 });
    enterJanuary();
    api.address = "month=2026-12";

    const drafts = monthNames(w.draw(MonthView, {}), "December 2026");
    expect(drafts.card).toContain("No approved time in December 2026 yet.");

    api.answers.set("entry.list", []);
    const empty = monthNames(w.draw(MonthView, {}), "December 2026");
    expect(empty.card).toContain("No time logged in December 2026 yet.");
    w.close();
  });

  it("stands in the card when its goal cannot be worked out", async () => {
    const w = await world({ confirmed: 226 });
    enterJanuary();
    api.errors.set("pace.usualDay", new Error("down"));

    api.address = "month=2026-12";
    const december = monthNames(w.draw(MonthView, {}), "December 2026");
    expect(december.card).toContain("Couldn&#x27;t work out December 2026&#x27;s goal.");

    api.address = "";
    const january = monthNames(w.draw(MonthView, {}), "This month");
    expect(january.card).toContain("Couldn&#x27;t work out this month&#x27;s goal.");
    w.close();
  });
});

describe("this month's hours on Time, Clients and Totals", () => {
  it("#1334: are the approved time, with the draft beside each, and rise together when it is approved", async () => {
    const w = await world({ confirmed: 226 });

    const before = w.figures();
    expect(before.strip.words).toContain("This month 3:46+ 3:15 waiting");
    expect(before.card.words).toContain("3 h 46 of 184 h (your usual month) · 2%");
    expect(before.client.words).toContain("This month3:46+ 3:15 waiting");
    expect(before.totals().words).toContain("Hours3:46+ 3:15 waiting");
    expect(before.row.words).toContain("3:46 this month");
    expect(before.projectRow().words).toContain("3:46+ 3:15 waiting");
    for (const place of [before.strip, before.card, before.client, before.row, before.projectRow(), before.totals()]) {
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
      for (const place of [after.strip, after.card, after.client, after.row, after.projectRow(), after.totals()]) {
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

  it("list a client with only a draft before a quiet one, though the quiet one is first by name", async () => {
    const w = await world({ confirmed: 0, idleClient: "Abacus" });

    const { row } = w.figures();

    // Neither has anything to bill, so both are under "All billed up".
    expect(row.words).toMatch(/Acme0:00 this month\+ 3:15 waiting.*AbacusNo time yet/);
    w.close();
  });

  it("name the waiting time of a project in By project, and mark only the draft's row", async () => {
    const w = await world({ confirmed: 226 });
    // As the list builds its groups from the month's entries once By project is pressed.
    const listed = orderByProject(api.answers.get("entry.list") as SheetEntry[]);

    const html = w.draw(ProjectGroups, {
      groups: groupByProject(listed, listed),
      editInPlace: false,
      editing: new Set<string>(),
      onEditDone: () => undefined,
    });

    const project = part(html, /<section aria-label="Website · Acme"[\s\S]*?<\/section>/);
    expect(project.words).toContain("+ 3:15 waitingTotal3:46");
    expect(project.waitingHref).toBe("/dashboard/inbox");
    const rows = html.match(/<li data-entry-id=[\s\S]*?<\/li>/g) ?? [];
    expect(rows).toHaveLength(2);
    const marked = rows.filter((row) => row.includes('aria-label="Draft: check it in the Inbox"'));
    expect(marked.map(words)).toEqual([expect.stringContaining("3:15")]);
    w.close();
  });

  it("name the waiting time on a filtered Time page and on the client's Time tab", async () => {
    const w = await world({ confirmed: 226 });
    const [client] = api.answers.get("clients.list") as ClientRow[];

    const filtered = words(w.draw(MonthView, { initialProject: "p1" }));
    const tab = w.draw(ProfileTime, { client, month: MONTH, today: DAY });

    expect(filtered).toContain("3:46 logged on this project + 3:15 waiting");
    expect(words(tab)).toContain("This month · 2 entries · 3:46+ 3:15 waiting");
    expect(tab.match(/aria-label="Draft: check it in the Inbox"/g)).toHaveLength(1);
    w.close();
  });
});
