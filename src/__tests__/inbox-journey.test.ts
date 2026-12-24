import { createElement } from "react";

import { Prisma } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { MobileNav } from "@/app/(main)/dashboard/_components/header/mobile-nav";
import { SideNav } from "@/app/(main)/dashboard/_components/header/side-nav";
import { InboxDraftRow } from "@/app/(main)/dashboard/inbox/_components/inbox-draft-row";
import { InboxWeekCard } from "@/app/(main)/dashboard/inbox/_components/inbox-week-card";
import { matchPagesAndSettings } from "@/lib/global-search";
import { approvable, draftsByDay, type InboxDraft, nextToApprove } from "@/lib/inbox";
import { callerFor as mcpCallerFor } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";
import { withEntryWriteHooks } from "./helpers/entry-write-hooks";

const menu = vi.hoisted(() => ({ drafts: [] as unknown[] }));

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard/month" }));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    entry: { drafts: { useQuery: () => ({ data: { drafts: menu.drafts, recent: [] } }) } },
    question: { list: { useQuery: () => ({ data: { open: [], closed: [] } }) } },
  },
}));

/**
 * The Inbox page's approvals: an approval confirms only the versions the page showed, whatever an
 * assistant writes in between. The real procedures and Prisma client run over a migrated SQLite standing in for D1; the
 * page's own rules (lib/inbox.ts) decide what is sent. The layout, the focus and the keyboard are in e2e/inbox.spec.ts.
 */

const SEEDED_AT = "2026-10-20T10:00:00.000Z";
const CHANGED = { code: "CONFLICT", message: "This draft changed. Check it again." };

type Seed = { id: string; date?: string; minutes?: number; note?: string; at?: string; user?: string; proof?: string };

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c1', 'App', 10000, 1);
    INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  const draft = ({ id, date = "2026-10-20", minutes = 60, note = "", at = SEEDED_AT, user = "u1", proof }: Seed) =>
    w.db
      .prepare(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, proof, state, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      )
      .run(id, user, user === "u1" ? "p1" : "p9", date, minutes, note, proof ?? null, at, at);
  /** The drafts as the browser holds them: read from the server and sent as JSON, so the dates are text. */
  const shown = async () => JSON.parse(JSON.stringify((await w.c.entry.drafts()).drafts)) as InboxDraft[];
  const stateOf = (id: string) =>
    (w.db.prepare("SELECT state FROM time_entries WHERE id = ?").get(id) as { state: string } | undefined)?.state;
  const decisions = () =>
    (
      w.db.prepare("SELECT entry_id, decision FROM entry_decisions ORDER BY entry_id").all() as {
        entry_id: string;
        decision: string;
      }[]
    ).map((d) => `${d.entry_id} ${d.decision}`);
  const asToken = (client = w.prisma) =>
    mcpCallerFor(client, "u1", { tokenId: "t1", tokenName: "Claude", draftsOnly: true });
  return { ...w, draft, shown, stateOf, decisions, asToken };
}

const find = (drafts: InboxDraft[], id: string) => {
  const found = drafts.find((d) => d.id === id);
  if (!found) throw new Error(`draft ${id} is not listed`);
  return found;
};

describe("approving what the page shows", () => {
  it("lists four drafts over two days, newest day first, with their proof lines and each day's time", async () => {
    const w = world();
    w.draft({ id: "a1", date: "2026-10-19", minutes: 60, proof: "PR 12 merged\nCI green" });
    w.draft({ id: "b1", date: "2026-10-20", minutes: 90 });
    w.draft({ id: "b2", date: "2026-10-20", minutes: 15 });
    w.draft({ id: "a2", date: "2026-10-19", minutes: 30 });

    const days = draftsByDay(await w.shown());

    expect(days.map((d) => [d.date, d.minutes, d.items.map((i) => i.id).sort()])).toEqual([
      ["2026-10-20", 105, ["b1", "b2"]],
      ["2026-10-19", 90, ["a1", "a2"]],
    ]);
    expect(find(days[1].items, "a1")).toMatchObject({
      project: "Acme / Website",
      proof: ["PR 12 merged", "CI green"],
      started_at: null,
      updated_at: SEEDED_AT,
    });
    expect(find(days[0].items, "b1").proof).toEqual([]);
  });

  it("Approve on a line confirms that draft, records it, and it leaves the list", async () => {
    const w = world();
    w.draft({ id: "d1" });
    w.draft({ id: "d2" });
    const [line] = approvable([find(await w.shown(), "d1")]);

    expect(await w.c.entry.approveDraft(line)).toEqual({ id: "d1", decision: "approved" });

    expect((await w.shown()).map((d) => d.id)).toEqual(["d2"]);
    expect([w.stateOf("d1"), w.decisions()]).toEqual(["confirmed", ["d1 approved"]]);
  });

  it("Approve all leaves a draft that was added or changed after the page loaded, and confirms the others", async () => {
    const w = world();
    for (const id of ["d1", "d2", "d3"]) w.draft({ id });
    const page = await w.shown();
    await w.asToken().entry.update({ id: "d2", minutes: 480 });
    const { id: added } = await w.asToken().entry.create({ projectId: "p1", date: "2026-10-20", minutes: 5, note: "" });

    expect(await w.c.entry.approveAll({ drafts: approvable(page) })).toEqual({ approved: 2, running: 0, changed: 1 });

    expect((await w.shown()).map((d) => [d.id, d.minutes]).sort()).toEqual(
      [
        ["d2", 480],
        [added, 5],
      ].sort(),
    );
    expect(w.decisions()).toEqual(["d1 approved", "d3 approved"]);
  });

  it("Approve on a line that changed after the page loaded answers CONFLICT and confirms nothing", async () => {
    const w = world();
    w.draft({ id: "d1" });
    const [stale] = approvable(await w.shown());
    await w.asToken().entry.update({ id: "d1", minutes: 480 });

    await expect(w.c.entry.approveDraft(stale)).rejects.toMatchObject(CHANGED);

    expect([w.stateOf("d1"), w.decisions()]).toEqual(["draft", []]);
    const [fresh] = await w.shown();
    expect(fresh.minutes).toBe(480);
    expect(await w.c.entry.approveDraft(approvable([fresh])[0])).toMatchObject({ id: "d1" });
  });

  it("a change that was stamped before the page's read but landed after it is not confirmed", async () => {
    const w = world();
    w.draft({ id: "x" });
    let page: InboxDraft[] = [];
    let y = "";
    const slow = withEntryWriteHooks(w.prisma, {
      before: async () => {
        await new Promise((r) => setTimeout(r, 5)); // y's stamp must really be later than the one the change to x took
        y = (await w.asToken().entry.create({ projectId: "p1", date: "2026-10-20", minutes: 20, note: "y" })).id;
        page = await w.shown();
      },
    });
    await w.asToken(slow).entry.update({ id: "x", minutes: 480 });
    const late = find(await w.shown(), "x");
    expect(Date.parse(String(late.updated_at))).toBeLessThan(Date.parse(String(find(page, y).updated_at)));

    expect(await w.c.entry.approveAll({ drafts: approvable(page) })).toEqual({ approved: 1, running: 0, changed: 1 });

    expect([w.stateOf(y), w.stateOf("x")]).toEqual(["confirmed", "draft"]);
    expect(w.decisions()).toEqual([`${y} approved`]);
    const [shownX] = approvable([find(page, "x")]);
    await expect(w.c.entry.approveDraft(shownX)).rejects.toMatchObject(CHANGED);
    expect(w.stateOf("x")).toBe("draft");
  });

  it("a draft inserted after the page's read with an older stamp than every shown one is not confirmed", async () => {
    const w = world();
    w.draft({ id: "d1" });
    const page = await w.shown();
    w.draft({ id: "late", at: "2026-10-01T10:00:00.000Z" });

    expect(await w.c.entry.approveAll({ drafts: approvable(page) })).toEqual({ approved: 1, running: 0, changed: 0 });

    expect([w.stateOf("d1"), w.stateOf("late")]).toEqual(["confirmed", "draft"]);
  });

  it("confirms more than 100 shown drafts, with the whole list as one bound value", async () => {
    const w = world();
    const ids = Array.from({ length: 150 }, (_, i) => `d${i}`);
    for (const id of ids) w.draft({ id });
    const updates: unknown[][] = [];
    const watched = new Proxy(w.prisma, {
      get: (target, name) => {
        if (name !== "$queryRaw") return Reflect.get(target, name);
        return (strings: TemplateStringsArray, ...values: unknown[]) => {
          if (strings[0].startsWith("UPDATE time_entries")) updates.push(Prisma.sql(strings, ...values).values);
          return target.$queryRaw(strings, ...values);
        };
      },
    });
    const drafts = approvable(await w.shown());

    const answer = await w.callerFor("u1", watched).entry.approveAll({ drafts });
    expect(answer).toEqual({ approved: 150, running: 0, changed: 0 });

    expect(await w.shown()).toEqual([]);
    expect(updates).toHaveLength(1);
    expect(updates[0].filter((v) => String(v).includes('"d149"'))).toEqual([JSON.stringify(drafts)]);
    expect(updates[0].length).toBeLessThanOrEqual(100);
  });

  it("a list that is empty, or names another account's draft, confirms nothing", async () => {
    const w = world();
    w.draft({ id: "d1" });
    w.draft({ id: "x1", user: "u2" });

    const nothing = { approved: 0, running: 0, changed: 0 };
    expect(await w.c.entry.approveAll({ drafts: [] })).toEqual(nothing);
    const theirs = [{ id: "x1", updatedAt: SEEDED_AT }];
    expect(await w.c.entry.approveAll({ drafts: theirs })).toEqual(nothing);

    expect([w.stateOf("d1"), w.stateOf("x1"), w.decisions()]).toEqual(["draft", "draft", []]);
  });

  it.each(["2026-10-20T10:00:00.500Z", "2026-10-20T10:00:00.500+00:00"])(
    "matches a draft stored at %s to the millisecond",
    async (at) => {
      const w = world();
      w.draft({ id: "d1", at });
      for (const updatedAt of ["2026-10-20T10:00:00.499Z", "2026-10-20T10:00:00.501Z"]) {
        await expect(w.c.entry.approveDraft({ id: "d1", updatedAt })).rejects.toMatchObject(CHANGED);
        const answer = await w.c.entry.approveAll({ drafts: [{ id: "d1", updatedAt }] });
        expect(answer).toEqual({ approved: 0, running: 0, changed: 1 });
      }
      expect(await w.c.entry.approveDraft(approvable(await w.shown())[0])).toEqual({ id: "d1", decision: "approved" });
    },
  );

  it("Save and approve of a draft that changed since Edit answers CONFLICT and stores nothing (issue 1022)", async () => {
    const w = world();
    w.draft({ id: "d1", note: "mine" });
    const [stale] = approvable(await w.shown());
    await w.asToken().entry.update({ id: "d1", minutes: 480, note: "theirs" });

    const typed = { projectId: "p2", date: "2026-10-19", minutes: 60, note: "typed" };
    await expect(w.c.entry.editAndApprove({ ...stale, ...typed })).rejects.toMatchObject(CHANGED);

    const kept = { state: "draft", project_id: "p1", date: "2026-10-20", minutes: 480, note: "theirs" };
    expect(await w.row("d1")).toMatchObject(kept);
    expect(w.decisions()).toEqual([]);
    const [fresh] = approvable(await w.shown());
    expect(await w.c.entry.editAndApprove({ ...fresh, ...typed })).toEqual({ id: "d1", decision: "changed" });
  });

  it("approving a day leaves a draft that changed after the page loaded, and says so (issue 1022)", async () => {
    const w = world();
    for (const id of ["d1", "d2"]) w.draft({ id });
    const drafts = approvable(await w.shown());
    await w.asToken().entry.update({ id: "d2", minutes: 480 });
    w.draft({ id: "unseen" });

    const answer = await w.c.entry.approveDay({ date: "2026-10-20", drafts });

    expect(answer).toEqual({ approved: 1, running: 0, changed: 1 });
    expect(["d1", "d2", "unseen"].map(w.stateOf)).toEqual(["confirmed", "draft", "draft"]);
    expect((await w.row("d2")).minutes).toBe(480);
    expect(w.decisions()).toEqual(["d1 approved"]);
  });

  it("an approval that names no version is refused and confirms nothing (issue 1022)", async () => {
    const w = world();
    w.draft({ id: "d1" });
    const { entry } = w.c;
    const refused = { code: "BAD_REQUEST" };
    const day = { date: "2026-10-20" };

    await expect(entry.approveDraft({ id: "d1" } as never)).rejects.toMatchObject(refused);
    await expect(entry.editAndApprove({ id: "d1", minutes: 5 } as never)).rejects.toMatchObject(refused);
    await expect(entry.approveDay(day as never)).rejects.toMatchObject(refused);
    await expect(entry.approveDay({ ...day, drafts: [{ id: "d1" }] } as never)).rejects.toMatchObject(refused);
    await expect(entry.approveAll(undefined as never)).rejects.toMatchObject(refused);
    await expect(entry.approveAll({ drafts: [{ id: "d1" }] } as never)).rejects.toMatchObject(refused);

    expect(await w.row("d1")).toMatchObject({ state: "draft", minutes: 60 });
    expect(w.decisions()).toEqual([]);
  });

  it("a running draft is not sent, can't be approved or edited, and stays listed after Approve all", async () => {
    const w = world();
    w.draft({ id: "d1" });
    w.draft({ id: "run" });
    w.db.prepare("UPDATE time_entries SET started_at = '2026-10-20T09:00:00.000Z' WHERE id = 'run'").run();
    const page = await w.shown();
    const refused = { code: "BAD_REQUEST", message: "Stop the timer first." };

    expect(approvable(page).map((d) => d.id)).toEqual(["d1"]);
    await expect(w.c.entry.approveDraft({ id: "run", updatedAt: SEEDED_AT })).rejects.toMatchObject(refused);
    await w.c.entry.approveAll({ drafts: approvable(page) });

    expect((await w.shown()).map((d) => d.id)).toEqual(["run"]);
    expect(w.decisions()).toEqual(["d1 approved"]);
  });

  it("refuses an updatedAt that is not a timestamp, and a draft that is gone answers NOT_FOUND", async () => {
    const w = world();
    w.draft({ id: "d1" });
    await expect(w.c.entry.approveDraft({ id: "d1", updatedAt: "yesterday" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    const [shown] = approvable(await w.shown());
    await w.c.entry.delete({ id: "d1" });
    await expect(w.c.entry.approveDraft(shown)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("the focus goes to the next line that can be approved, else the one before, else nowhere", () => {
    const line = (id: string, date: string, isRunning = false) => ({
      id,
      date,
      minutes: 30,
      started_at: isRunning ? SEEDED_AT : null,
      updated_at: SEEDED_AT,
    });
    const days = draftsByDay([line("old", "2026-10-19"), line("new", "2026-10-20"), line("run", "2026-10-20", true)]);

    expect(nextToApprove(days, "new")).toBe("old");
    expect(nextToApprove(days, "old")).toBe("new");
    expect(nextToApprove(draftsByDay([line("only", "2026-10-20")]), "only")).toBeNull();
  });
});

describe("what the page and the menus draw", () => {
  const words = (markup: string) =>
    markup
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const draft: InboxDraft = {
    id: "d1",
    date: "2026-10-20",
    project_id: "p1",
    project: "Acme / Website",
    minutes: 90,
    note: "login fix",
    proof: ["PR 12 merged", "CI green"],
    started_at: null,
    updated_at: SEEDED_AT,
  };
  const row = (over: Partial<InboxDraft> = {}) =>
    renderToStaticMarkup(
      createElement(InboxDraftRow, {
        draft: { ...draft, ...over },
        project: null,
        isEditing: false,
        isRejecting: false,
        isOtherOpen: false,
        isBusy: false,
        onEdit: vi.fn(),
        onAskReject: vi.fn(),
        onCancel: vi.fn(),
        onApprove: vi.fn(),
        onSave: vi.fn(),
        onReject: vi.fn(),
      }),
    );
  const buttons = (markup: string) => markup.match(/<button[^>]*>/g) ?? [];
  const isOff = (button: string) => button.includes('disabled=""');

  it("a line shows the project, note, proof and time, and its buttons name the project and time", () => {
    const markup = row();
    expect(words(markup)).toBe("Acme / Website login fix PR 12 merged CI green 1:30 Reject Edit Approve");
    expect(buttons(markup).map((b) => b.match(/aria-label="([^"]*)"/)?.[1])).toEqual([
      "Reject Acme / Website 1:30",
      "Edit Acme / Website 1:30",
      "Approve Acme / Website 1:30",
    ]);
    expect(buttons(markup).map(isOff)).toEqual([false, false, false]);
  });

  it("a line with a running timer says so and has its buttons off", () => {
    const markup = row({ started_at: SEEDED_AT });
    expect(words(markup)).toContain("Timer running");
    expect(buttons(markup).map(isOff)).toEqual([true, true, true]);
  });

  it("the week card's confirmed and waiting add up to its total, and drafts of other weeks are not in it", async () => {
    const w = world();
    w.draft({ id: "d1", date: "2026-10-20", minutes: 90 });
    w.draft({ id: "d2", date: "2026-10-12", minutes: 45 });
    await w.c.entry.create({ projectId: "p1", date: "2026-10-21", minutes: 60, note: "" });

    const entries = await w.c.entry.list({ from: "2026-10-19", to: "2026-10-25" });

    const card = renderToStaticMarkup(createElement(InboxWeekCard, { entries }));
    expect(words(card)).toBe("This week 2:30 Confirmed 1:00 Waiting 1:30");
  });

  it("both menus start with Inbox and its count, which is left out at zero, and the search finds the page", () => {
    menu.drafts = [draft, draft, draft, draft];
    for (const nav of [MobileNav, SideNav]) {
      const link = renderToStaticMarkup(createElement(nav)).match(/<a [^>]*href="\/dashboard\/inbox".*?<\/a>/)?.[0];
      expect(words(link ?? "")).toBe("Inbox 4 4 waiting");
    }
    menu.drafts = [];
    expect(words(renderToStaticMarkup(createElement(MobileNav)))).toBe("Inbox Time Invoices Clients Totals");
    expect(matchPagesAndSettings("approve").map((r) => r.href)).toEqual(["/dashboard/inbox"]);
  });

  it.each([MobileNav, SideNav])("a menu lists its five pages in order, with and without drafts", (nav) => {
    const pages = () =>
      [...renderToStaticMarkup(createElement(nav)).matchAll(/<a [^>]*href="(\/dashboard\/\w+)".*?<\/a>/g)]
        .slice(0, 5)
        .map(([link, href]) => `${words(link).split(" ")[0]} ${href}`);
    for (const drafts of [[], [draft]]) {
      menu.drafts = drafts;
      expect(pages()).toEqual([
        "Inbox /dashboard/inbox",
        "Time /dashboard/month",
        "Invoices /dashboard/invoices",
        "Clients /dashboard/clients",
        "Totals /dashboard/report",
      ]);
    }
  });

  it("the side menu's logo leads to the account's home, or to the page that finds it", () => {
    const logo = (home?: string) => renderToStaticMarkup(createElement(SideNav, { home })).match(/href="([^"]*)"/)?.[1];
    expect(logo("/dashboard/inbox")).toBe("/dashboard/inbox");
    expect(logo()).toBe("/dashboard");
  });
});
