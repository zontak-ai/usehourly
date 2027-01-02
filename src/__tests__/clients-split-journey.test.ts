import { createElement } from "react";

import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createTRPCClient, TRPCClientError, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { ClientListPane } from "@/app/(main)/dashboard/clients/_components/client-list-pane";
import { ClientProfile } from "@/app/(main)/dashboard/clients/_components/client-profile";
import type { ClientRow } from "@/app/(main)/dashboard/clients/_components/client-types";
import { ProfileProjects } from "@/app/(main)/dashboard/clients/_components/profile-projects";
import { ClientInitial } from "@/components/client-initial";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  billBarDetail,
  clientIdFromPath,
  clientListLine,
  clientPath,
  defaultClientId,
  groupClientList,
  usualRate,
} from "@/lib/client-list";
import { formatDuration } from "@/lib/duration";
import { refreshFiguresLink } from "@/lib/figures-refresh";
import { usagePageForPath } from "@/lib/usage";
import type { AppRouter } from "@/server/routers/_app";

import { sqliteWorld } from "./billed-world";

// Issue #238: the Clients split view. A freelancer with four clients opens Clients: the ones with time to bill come
// first (most money first), the profile of the top one shows, and its bill bar says how much and since when.
const clients = [
  { id: "g", name: "Greyfield Press" },
  { id: "m", name: "My own business" },
  { id: "n", name: "Northwind Studio" },
  { id: "f", name: "Fable Labs" },
];
const cents: Record<string, number> = { f: 107_250, n: 41_250, m: 0, g: 0 };
const month: Record<string, number> = { f: 1230, n: 600, m: 135, g: 0 };
/** Waiting money only: every project has a rate. */
const rated = (amount: number) => ({ cents: amount, noRate: { minutes: 0, projectIds: [] } });
/** The text between the tags of React's own output, to read what a person sees. It does not sanitize anything. */
const words = (html: string) => html.split(/<[^>]*>/).join("");
/** The profile's `editing` prop while no project is being edited. */
const notEditing = {
  editingId: null,
  logoDraft: undefined,
  isSaving: false,
  saveProject: async () => undefined,
  pickProjectLogo: async () => undefined,
  removeLogoDraft: () => undefined,
  startEditing: () => undefined,
  stopEditing: () => undefined,
};

describe("Clients split view: the list", () => {
  it("puts clients with time to bill first, most money first, then the billed-up ones (active before quiet)", () => {
    const groups = groupClientList(
      clients,
      (c) => rated(cents[c.id]),
      (c) => month[c.id],
    );
    expect(groups.toBill.map((c) => c.name)).toEqual(["Fable Labs", "Northwind Studio"]);
    expect(groups.billed.map((r) => [r.client.name, r.quiet])).toEqual([
      ["My own business", false],
      ["Greyfield Press", true],
    ]);
    // A wide screen opens the top of the list when the address names no client.
    expect(defaultClientId(groups)).toBe("f");
  });

  it("orders equal amounts by name, and falls back to the first billed-up client when nothing is waiting", () => {
    const groups = groupClientList(
      clients,
      (c) => rated(c.id === "g" || c.id === "n" ? 500 : 0),
      () => undefined,
    );
    expect(groups.toBill.map((c) => c.id)).toEqual(["g", "n"]);
    const none = groupClientList(
      clients,
      () => undefined, // no unbilled row at all
      () => undefined,
    );
    expect(none.toBill).toEqual([]);
    expect(defaultClientId(none)).toBe("f"); // alphabetical, every client active until totals arrive
    expect(defaultClientId({ toBill: [], billed: [] })).toBeNull();
  });

  it("says this month's time, or how long a client has been quiet", () => {
    const today = "2026-10-23";
    expect(clientListLine(750, "2026-10-22", today)).toBe("12:30 this month");
    expect(clientListLine(0, null, today)).toBe("No time yet");
    expect(clientListLine(0, "2026-09-28", today)).toBe("quiet for 3 weeks");
    expect(clientListLine(0, "2026-10-13", today)).toBe("quiet for 10 days");
    expect(clientListLine(0, "2026-10-22", today)).toBe("quiet for 1 day");
    expect(clientListLine(0, "2026-08-01", today)).toBe("quiet for 11 weeks");
    expect(clientListLine(0, "2026-10-01", null)).toBe("No time this month"); // before the browser's date is known
  });

  it("says 0:00 this month, not that nothing was logged, when the month holds only drafts", () => {
    expect(clientListLine(0, "2026-10-22", "2026-10-23", 195)).toBe("0:00 this month");
    expect(clientListLine(60, "2026-10-22", "2026-10-23", 195)).toBe("1:00 this month");
  });

  // What the list shows of these figures, and who it calls quiet: month-one-number-journey.test.ts.
  it("gets this month's hours without drafts, their time beside them, and only the caller's own", async () => {
    const w = sqliteWorld();
    const monthRange = { from: "2026-12-01", to: "2026-12-31" };
    const { id: draftsOnly } = await w.c.clients.create({ name: "Zed" });
    const project = await w.c.project.create({ clientId: draftsOnly, name: "Work", hourlyRate: 0 });
    await w.c.entry.create({ projectId: "p1", date: "2026-12-15", minutes: 60, note: "" });
    w.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, logged_by, created_at, updated_at)
       VALUES ('d1', 'u1', '${project.id}', '2026-12-15', 195, '', 'draft', 'Flow', '2026-12-15T10:00:00.000Z', '2026-12-15T10:00:00.000Z')`,
    );
    const totals = await w.c.project.totals(monthRange);
    expect(totals[project.id]).toEqual({ total: 0, range: 0, waiting: 195, last: "2026-12-15" });
    expect(totals.p1).toEqual({ total: 180, range: 60, waiting: 0, last: "2026-12-15" });
    expect(await w.callerFor("u2").project.totals(monthRange)).toEqual({});
  });
});

describe("Clients split view: figures after a change", () => {
  const today = "2026-12-15";
  const month = { from: "2026-12-01", to: "2026-12-31" };

  /**
   * What Clients watches, over the real procedures and the provider's link: p1 has no rate, a $1,000 monthly budget and
   * 2:00 of work today. The figures are cached for a minute, as in the provider.
   */
  async function watchClients() {
    const w = sqliteWorld();
    await w.c.project.update({
      id: "p1",
      hourlyRate: 0,
      budgetAmount: 100_000,
      budgetUnit: "dollars",
      budgetPeriod: "month",
    });
    const entry = await w.c.entry.create({ projectId: "p1", date: today, minutes: 120, note: "" });

    const queryClient = new QueryClient();
    /** Stands in for HTTP: hands the two changes of this journey to the server's procedures. */
    const server: TRPCLink<AppRouter> =
      () =>
      ({ op }) =>
        observable((observer) => {
          const call =
            op.path === "project.update"
              ? w.c.project.update(op.input as Parameters<typeof w.c.project.update>[0])
              : w.c.entry.update(op.input as Parameters<typeof w.c.entry.update>[0]);
          call.then(
            (data) => {
              observer.next({ result: { type: "data", data } });
              observer.complete();
            },
            (err) => observer.error(TRPCClientError.from(err)),
          );
        });
    const client = createTRPCClient<AppRouter>({ links: [refreshFiguresLink(queryClient), server] });

    const watch = <T>(path: string[], input: object, queryFn: () => Promise<T>) => {
      const observer = new QueryObserver(queryClient, {
        queryKey: [path, { input, type: "query" }],
        queryFn,
        staleTime: 60_000,
      });
      const stop = observer.subscribe(() => undefined);
      return { data: () => observer.getCurrentResult().data, stop };
    };
    const unbilled = watch(["invoice", "unbilled"], { today }, () => w.c.invoice.unbilled({ today }));
    const totals = watch(["project", "totals"], month, () => w.c.project.totals(month));
    const budgets = watch(["project", "budgets"], month, () => w.c.project.budgets(month));

    return {
      client,
      entryId: entry.id,
      figures: () => ({
        unbilled: unbilled.data()?.find((u) => u.clientId === "c1"),
        totals: totals.data()?.p1,
        budget: budgets.data()?.p1,
      }),
      close: () => {
        for (const query of [unbilled, totals, budgets]) query.stop();
        queryClient.clear();
      },
    };
  }

  it("shows a saved rate and then a changed entry without a reload", async () => {
    const { client, entryId, figures, close } = await watchClients();
    await vi.waitFor(() => expect(figures()).toMatchObject({ totals: { range: 120 }, budget: { used: 0 } }));

    await vi.waitFor(() => expect(figures().unbilled).toMatchObject({ cents: 0, noRate: { minutes: 120 } }));

    // Only the id and the rate: what the warning on New invoice sends.
    await client.project.update.mutate({ id: "p1", hourlyRate: 6000 });
    await vi.waitFor(() =>
      expect(figures()).toMatchObject({
        unbilled: { cents: 12_000, minutes: 120, noRate: { minutes: 0 } },
        budget: { used: 12_000 },
      }),
    );

    await client.entry.update.mutate({ id: entryId, minutes: 150 });
    await vi.waitFor(() =>
      expect(figures()).toMatchObject({
        unbilled: { cents: 15_000, minutes: 150 },
        totals: { range: 150 },
        budget: { used: 15_000 },
      }),
    );
    close();
  });
});

// Issue #1322: time on a project without a rate is worth $0.00, but it was never billed.
describe("Clients split view: hours without a rate", () => {
  type World = ReturnType<typeof sqliteWorld>;
  const today = "2026-12-15";

  /** Acme's one project (p1) has no rate; its 2:00 from October stays on its invoice. */
  async function unratedWorld() {
    const w = sqliteWorld();
    await w.c.project.update({ id: "p1", hourlyRate: 0 });
    return w;
  }

  const log = (w: World, projectId: string, minutes: number) =>
    w.c.entry.create({ projectId, date: today, minutes, note: "" });

  /** A project of Acme's (or of `clientId`) with `minutes` of work waiting. */
  async function projectWith(
    w: World,
    {
      name,
      hourlyRate,
      minutes,
      clientId = "c1",
    }: { name: string; hourlyRate: number; minutes: number; clientId?: string },
  ) {
    const project = await w.c.project.create({ clientId, name, hourlyRate });
    await log(w, project.id, minutes);
    return project.id;
  }

  /** What Clients draws from: the server's answers, the list's groups, and Acme's card and row as visible words. */
  async function onClients(w: World) {
    const [listed, unbilled] = await Promise.all([w.c.clients.list(), w.c.invoice.unbilled()]);
    // As the browser receives them: over the wire a date is text.
    const clientRows = JSON.parse(JSON.stringify(listed)) as ClientRow[];
    const unbilledOf = (c: { id: string }) => unbilled.find((u) => u.clientId === c.id);
    const groups = groupClientList(clientRows, unbilledOf, () => undefined);
    const acme = () => {
      const client = clientRows.find((c) => c.id === "c1");
      if (!client) throw new Error("Acme is not listed");
      return client;
    };
    const card = () => {
      const client = acme();
      const profile = createElement(ClientProfile, {
        client,
        allClients: clientRows,
        logos: {},
        totals: undefined,
        budgets: undefined,
        editing: notEditing,
        unbilled: unbilledOf(client),
        invoiceCount: 1,
        month: { from: "2026-12-01", to: "2026-12-31" },
        today,
        onArchiveClient: () => undefined,
        onArchiveProject: () => undefined,
      });
      // The app's root provides the tooltips that the profile's icon buttons need.
      const html = renderToStaticMarkup(createElement(TooltipProvider, null, profile));
      return {
        html,
        words: words(html),
        figures: words(/<dl[^>]*data-testid="client-figures"[\s\S]*?<\/dl>/.exec(html)?.[0] ?? ""),
      };
    };
    /** Acme's row in the list, with the amount and hours as the page hands them over. */
    const row = (amount?: string) => {
      const minutes = unbilledOf(acme())?.noRate.minutes;
      const item = { client: acme(), line: "", amount, noRate: minutes ? formatDuration(minutes) : undefined };
      return words(
        renderToStaticMarkup(
          createElement(ClientListPane, {
            toBill: [item],
            billed: [],
            selectedId: null,
            search: "",
            onSearch: () => undefined,
            showSearch: false,
            onOpen: () => undefined,
          }),
        ),
      );
    };
    return {
      unbilled,
      toBill: groups.toBill.map((c) => c.name),
      billed: groups.billed.map((r) => r.client.name),
      card,
      row,
    };
  }

  it("#1322: puts a client whose only waiting time has no rate under To bill and names the hours", async () => {
    const w = await unratedWorld();
    await log(w, "p1", 120);

    const page = await onClients(w);

    expect(page.unbilled).toMatchObject([{ clientId: "c1", cents: 0, noRate: { minutes: 120, projectIds: ["p1"] } }]);
    expect(page.toBill).toEqual(["Acme"]);
    expect(page.billed).toEqual([]);
    const card = page.card();
    expect(card.figures).toContain("Not invoiced2:00with no rate");
    expect(card.words).not.toContain("$0.00");
    expect(card.words).toContain("Set a rate for Website");
    expect(card.html).not.toContain('data-testid="bill-bar"'); // New invoice refuses a $0.00 invoice
    expect(page.row()).toContain("2:00no rate");
  });

  it("keeps the money as the figure and names the hours without a rate beside it", async () => {
    const w = sqliteWorld();
    await log(w, "p1", 60);
    await projectWith(w, { name: "Design", hourlyRate: 0, minutes: 120 });

    const page = await onClients(w);

    const card = page.card();
    expect(card.figures).toContain("Not invoiced$100.00+ 2:00 with no rate");
    expect(card.words).toContain("Set a rate for Design");
    expect(card.html).toContain('data-testid="bill-bar"');
    expect(page.row("$100.00")).toContain("$100.00+ 2:00 no rate");
  });

  it("orders every client with money before those with only hours without a rate: most hours, then name", async () => {
    const w = sqliteWorld();
    const waiting = [
      { name: "Bee", hourlyRate: 0, minutes: 60 },
      { name: "Small money", hourlyRate: 6000, minutes: 1 },
      { name: "Zed", hourlyRate: 0, minutes: 180 },
      { name: "Ant", hourlyRate: 0, minutes: 60 },
      { name: "Big money", hourlyRate: 6000, minutes: 30 },
    ];
    for (const { name, hourlyRate, minutes } of waiting) {
      const { id } = await w.c.clients.create({ name });
      await projectWith(w, { name: "Work", hourlyRate, minutes, clientId: id });
    }

    const page = await onClients(w);

    expect(page.toBill).toEqual(["Big money", "Small money", "Zed", "Ant", "Bee"]);
    expect(page.billed).toEqual(["Acme"]);
  });

  it("leaves a client with time only on a project that is not billable under All billed up", async () => {
    const w = await unratedWorld();
    await w.c.project.update({ id: "p1", billable: false });
    await log(w, "p1", 120);

    const page = await onClients(w);

    expect(page.billed).toEqual(["Acme"]);
    const card = page.card();
    expect(card.figures).toContain("Not invoiced$0.00");
    expect(card.words).not.toContain("Set a rate");
    expect(card.words).not.toContain("with no rate");
  });

  it("counts a draft without a rate only once it is approved", async () => {
    const w = await unratedWorld();
    w.db.exec(
      `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, logged_by, created_at, updated_at)
       VALUES ('d1', 'u1', 'p1', '${today}', 90, 'fix', 'draft', 'Flow', '${today}T10:00:00.000Z', '${today}T10:00:00.000Z')`,
    );
    const before = await onClients(w);
    expect(before.toBill).toEqual([]);
    expect(before.billed).toEqual(["Acme"]);

    await w.c.entry.approveDraft(await w.versionShown("d1"));

    const after = await onClients(w);
    expect(after.toBill).toEqual(["Acme"]);
    expect(after.card().figures).toContain("Not invoiced1:30with no rate");
  });

  it("leaves a client with everything invoiced under All billed up, also when the project has no rate", async () => {
    const page = await onClients(await unratedWorld());

    expect(page.unbilled).toEqual([]);
    expect(page.toBill).toEqual([]);
    expect(page.billed).toEqual(["Acme"]);
  });

  it("offers the rate of the project that has the waiting time, or New invoice once it is archived", async () => {
    const w = await unratedWorld(); // p1 "Website" has no rate and nothing waiting
    const designId = await projectWith(w, { name: "Design", hourlyRate: 0, minutes: 120 });

    const listed = (await onClients(w)).card();
    expect(listed.words).toContain("Set a rate for Design");
    expect(listed.words).not.toContain("Set a rate for Website");

    await w.c.project.archive({ id: designId });

    const archived = (await onClients(w)).card();
    expect(archived.words).toContain("Set a rate on a new invoice");
    expect(archived.html).toContain('href="/dashboard/invoices/new?client=c1"');
    expect(archived.words).not.toContain("Set a rate for");
  });
});

describe("Clients split view: the profile", () => {
  it("names the rate that carries most of the client's time, ignoring non-billable and unrated projects", () => {
    const projects = [
      { id: "a", hourly_rate: 9500, billable: true },
      { id: "b", hourly_rate: 8500, billable: true },
      { id: "c", hourly_rate: 9500, billable: true },
      { id: "d", hourly_rate: 20_000, billable: false },
      { id: "e", hourly_rate: 0, billable: true },
    ];
    const minutes: Record<string, number> = { a: 100, b: 150, c: 100, d: 9999, e: 9999 };
    expect(usualRate(projects, (id) => minutes[id])).toBe(9500); // 200 minutes at $95 beats 150 at $85
    expect(usualRate(projects, () => 0)).toBe(9500); // no time yet: the most common rate
    expect(usualRate([projects[3], projects[4]], () => 0)).toBeNull();
    expect(
      usualRate(
        [
          { id: "x", hourly_rate: 5000, billable: true },
          { id: "y", hourly_rate: 7000, billable: true },
        ],
        () => 0,
      ),
    ).toBe(7000); // a full tie goes to the higher rate
  });

  it("writes the bill bar's line: hours, the days they cover and the age of the oldest day", () => {
    const u = { minutes: 690, from: "2026-10-09", to: "2026-10-22" };
    expect(billBarDetail(u, "2026-10-23", "en-US")).toBe("11:30 h from Oct 9 to Oct 22 · oldest day 14 days ago");
    expect(billBarDetail({ minutes: 120, from: "2026-10-22", to: "2026-10-22" }, "2026-10-23", "en-US")).toBe(
      "2:00 h on Oct 22 · oldest day yesterday",
    );
    expect(billBarDetail({ minutes: 30, from: "2026-10-23", to: "2026-10-23" }, "2026-10-23", "en-US")).toBe(
      "0:30 h on Oct 23 · oldest day today",
    );
    // Another year shows its year; before the browser's date is known the age is left out.
    expect(billBarDetail({ minutes: 60, from: "2025-12-30", to: "2026-01-02" }, "2026-01-05", "en-US")).toBe(
      "1:00 h from Dec 30, 2025 to Jan 2 · oldest day 6 days ago",
    );
    expect(billBarDetail(u, null, "en-US")).toBe("11:30 h from Oct 9, 2026 to Oct 22, 2026");
  });

  it("gives each client its own address, which counts as the Clients page", () => {
    expect(clientPath("abc-1")).toBe("/dashboard/clients/abc-1");
    expect(clientIdFromPath("/dashboard/clients/abc-1")).toBe("abc-1");
    expect(clientIdFromPath("/dashboard/clients/abc-1/")).toBe("abc-1");
    expect(clientIdFromPath("/dashboard/clients")).toBeNull();
    expect(clientIdFromPath("/dashboard/clients/archived")).toBeNull();
    expect(clientIdFromPath("/dashboard/clients/a/b")).toBeNull();
    expect(clientIdFromPath("/dashboard/clients/%E0%A4%A")).toBeNull(); // a broken address is no client
    expect(usagePageForPath("/dashboard/clients/abc-1")).toBe("clients");
    expect(usagePageForPath("/dashboard/clients/archived")).toBeNull();
  });

  it("#1452: shows the name's first whole character as the initial", () => {
    const initial = (name: string) => words(renderToStaticMarkup(createElement(ClientInitial, { name })));
    expect(initial("🚀 Rocket")).toBe("🚀");
    expect(initial("acme")).toBe("A");
    expect(initial("")).toBe("?");
    expect(initial("Ada Lovelace")).toBe("A");
    expect(initial("🇨🇿 Praha")).toBe("🇨🇿");
    expect(initial("👩‍💻 Studio")).toBe("👩‍💻");
  });

  it("#1452: lets a long one-word name wrap in the line that says there are no projects", async () => {
    const w = sqliteWorld();
    const name = "W".repeat(80);
    const { id } = await w.c.clients.create({ name });
    // As the browser receives them: over the wire a date is text.
    const clientRows = JSON.parse(JSON.stringify(await w.c.clients.list())) as ClientRow[];
    const client = clientRows.find((c) => c.id === id);
    if (!client) throw new Error("the new client is not listed");

    const html = renderToStaticMarkup(
      createElement(ProfileProjects, {
        client,
        allClients: clientRows,
        logos: {},
        totals: undefined,
        budgets: undefined,
        editing: notEditing,
        adding: false,
        onAddingChange: () => undefined,
        onArchiveProject: () => undefined,
      }),
    );

    const paragraph = /<p class="([^"]*)">No projects yet\.[\s\S]*?<\/p>/.exec(html);
    expect(words(paragraph?.[0] ?? "")).toContain(`for ${name}.`);
    expect(paragraph?.[1].split(" ")).toContain("break-words");
  });
});
