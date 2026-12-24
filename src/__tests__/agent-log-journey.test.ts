import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxLogCard } from "@/app/(main)/dashboard/inbox/_components/inbox-log-card";
import { eventText, eventTime, type InboxEvent } from "@/lib/inbox";
import { callerFor as mcpCallerFor } from "@/server/mcp/tools";

import { sqliteWorld } from "./billed-world";

vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["signOff"]));

/**
 * "What the agents did" on the Inbox page: an agent drafts and asks, the person decides, a client
 * signs off, and the log tells it, newest first. The real procedures and Prisma client run over a migrated SQLite
 * standing in for D1. The layout and Show more in a browser are in e2e/inbox.spec.ts.
 */

const DAY = "2026-10-20";
const DRAFT = { projectId: "p1", date: DAY, note: "" };
const EMPTY = "Nothing yet. What your agents draft, ask and change shows here.";

/** Only the clock is fake: each step of a journey happens a minute after the one before. */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 20, 11, 0));
});
afterEach(() => vi.useRealTimers());

function world() {
  const w = sqliteWorld();
  w.db.exec(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p2', 'u1', 'c1', 'App', 10000, 1);
    INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u2', 'Other');
    INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable) VALUES ('p9', 'u2', 'c9', 'Theirs', 10000, 1);`);
  const agent = (userId = "u1") =>
    mcpCallerFor(w.prisma, userId, { tokenId: `t-${userId}`, tokenName: "Flow", draftsOnly: true });
  /** Runs one step, then moves the clock on by a minute. */
  const step = async <T>(action: Promise<T>): Promise<T> => {
    const result = await action;
    vi.setSystemTime(Date.now() + 60_000);
    return result;
  };
  const draft = async (minutes: number) => (await step(agent().entry.create({ ...DRAFT, minutes }))).id;
  const events = async () => (await w.c.agentLog.list({})).items;
  /** The log's sentences, newest first. */
  const sentences = async () => (await events()).map(eventText);
  return { ...w, agent, step, draft, events, sentences };
}

type World = ReturnType<typeof world>;

const card = (events: readonly InboxEvent[], over: { hasMore?: boolean; isLoadingMore?: boolean } = {}) =>
  renderToStaticMarkup(
    createElement(InboxLogCard, { events, today: DAY, hasMore: false, isLoadingMore: false, onMore: vi.fn(), ...over }),
  );
const words = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Reads the whole log by its cursors; `between` runs after the first page. */
async function readAll(c: World["c"], between?: () => void) {
  const pages: InboxEvent[][] = [];
  let cursor: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof c.agentLog.list>> = await c.agentLog.list({ cursor });
    pages.push(page.items);
    cursor = page.nextCursor;
    if (pages.length === 1) between?.();
  } while (cursor !== null);
  return pages;
}

describe("drafts and decisions in the log", () => {
  it("two drafts and one approval are three lines, newest first, with the agent's name and the times", async () => {
    const w = world();
    const first = await w.draft(90);
    await w.draft(45);
    await w.step(w.c.entry.approveDraft(await w.versionShown(first)));

    const events = await w.events();

    expect(events.map((e) => e.kind)).toEqual(["decided", "drafted", "drafted"]);
    expect(events[0].at).toBe(new Date(2026, 9, 20, 11, 2).toISOString());
    expect(words(card(events))).toBe(
      "What the agents did Today 11:02 You approved 1:30 for Acme Today 11:01 Flow drafted 0:45 for Acme Today 11:00 Flow drafted 1:30 for Acme",
    );
  });

  it("an approval with other minutes names both times, and the drafted line keeps the first", async () => {
    const w = world();
    await w.step(w.c.entry.editAndApprove({ ...(await w.versionShown(await w.draft(90))), minutes: 75 }));
    expect(await w.sentences()).toEqual(["You changed 1:30 to 1:15 for Acme", "Flow drafted 1:30 for Acme"]);
  });

  it.each([{ note: "what I did" }, { projectId: "p2" }])(
    "an approval that changes only %o names one time",
    async (edit) => {
      const w = world();
      await w.step(w.c.entry.editAndApprove({ ...(await w.versionShown(await w.draft(90))), ...edit }));
      expect((await w.events())[0]).toMatchObject({ decision: "changed" });
      expect(await w.sentences()).toEqual(["You approved 1:30 for Acme", "Flow drafted 1:30 for Acme"]);
    },
  );

  it("a rejected draft keeps its rejected line and loses its drafted line", async () => {
    const w = world();
    await w.step(w.c.entry.rejectDraft(await w.versionShown(await w.draft(45))));
    expect(await w.sentences()).toEqual(["You rejected 0:45 for Acme"]);
  });

  it("a running timer is a started timer, and a rejected timer once it is rejected", async () => {
    const w = world();
    const { id } = await w.step(w.agent().entry.start(DRAFT));
    expect(await w.sentences()).toEqual(["Flow started a timer for Acme"]);
    await w.step(w.c.entry.rejectDraft(await w.versionShown(id)));
    expect(await w.sentences()).toEqual(["You rejected a timer for Acme"]);
  });

  it.each([
    [90, "You approved 1:30 for Acme", "An agent changed 1:30 to 2:00 for Acme"],
    [75, "You changed 1:30 to 1:15 for Acme", "An agent changed 1:15 to 2:00 for Acme"],
  ])(
    "a token's change after an approval at %i minutes is told, and the drafted line keeps 1:30",
    async (minutes, approved, changed) => {
      const w = world();
      const id = await w.draft(90);
      await w.step(w.c.entry.editAndApprove({ ...(await w.versionShown(id)), minutes }));
      await w.step(w.agent().entry.update({ id, minutes: 120 }));
      await w.step(w.c.entry.approveDraft(await w.versionShown(id)));
      expect((await w.sentences()).reverse()).toEqual([
        "Flow drafted 1:30 for Acme",
        approved,
        changed,
        "You approved 2:00 for Acme",
      ]);
    },
  );

  it("a token's change to the note alone names one time", async () => {
    const w = world();
    const id = await w.draft(90);
    await w.step(w.c.entry.approveDraft(await w.versionShown(id)));
    await w.step(w.agent().entry.update({ id, note: "more" }));
    expect((await w.sentences())[0]).toBe("An agent changed 1:30 for Acme");
  });

  it("the lines use the client's name of today, and the fallback name once the project is deleted", async () => {
    const w = world();
    await w.step(w.c.entry.approveDraft(await w.versionShown(await w.draft(90))));
    await w.c.clients.update({ id: "c1", name: "Shared Co", legalName: "", address: "", logo: null });
    expect(await w.sentences()).toEqual(["You approved 1:30 for Shared Co", "Flow drafted 1:30 for Shared Co"]);

    w.db.exec("DELETE FROM projects WHERE id = 'p1'");
    expect(await w.sentences()).toEqual(["You approved 1:30 for Deleted project"]);
  });

  it("time the person logs, or a token logs as confirmed, is not in the log", async () => {
    const w = world();
    await w.c.entry.create({ ...DRAFT, minutes: 60 });
    await mcpCallerFor(w.prisma, "u1", { tokenId: "t2", tokenName: "Direct" }).entry.create({ ...DRAFT, minutes: 30 });
    expect(await w.sentences()).toEqual([]);
  });
});

describe("questions and sign-offs in the log", () => {
  it("tells what was asked, answered and skipped; a closed question keeps its asked line", async () => {
    const w = world();
    const ask = (question: string) => w.step(w.agent().question.ask({ question, answers: ["Website", "App"] }));
    const first = await ask("Which project for Tue 16:00 to 17:10?");
    const second = await ask("Is Friday a day off?");
    await w.step(w.c.question.answer({ id: first.id, answer: "Website" }));
    await w.step(w.c.question.skip({ id: second.id }));
    expect(await w.sentences()).toEqual([
      "You skipped a question from Flow",
      "You answered Flow: Website",
      "Flow asked: Is Friday a day off?",
      "Flow asked: Which project for Tue 16:00 to 17:10?",
    ]);
  });

  it("a text that looks like a timestamp stays text, and so do the other lines", async () => {
    const w = world();
    const stamp = "2026-10-20T10:00:00Z";
    const { id } = await w.step(w.agent().question.ask({ question: "When?", answers: [stamp] }));
    await w.step(w.agent().question.ask({ question: stamp, answers: ["Yes"] }));
    await w.step(w.c.question.answer({ id, answer: stamp }));
    expect(await w.sentences()).toEqual([`You answered Flow: ${stamp}`, `Flow asked: ${stamp}`, "Flow asked: When?"]);
  });

  it("a timesheet the client approved is one line, also after the link is revoked; an open link is none", async () => {
    const w = world();
    const range = { from: "2026-10-01", to: "2026-10-07" };
    const signed = await w.step(w.c.timesheetShare.create({ ...range, title: "Acme · Oct 1 – Oct 7" }));
    await w.step(w.c.timesheetShare.create({ ...range, title: "Still open" }));
    expect(await w.sentences()).toEqual([]);

    await w.step(w.c.timesheetShare.approve({ token: signed.token, name: "Ann" }));
    await w.c.timesheetShare.revoke({ id: signed.id });

    const [event, ...others] = await w.events();
    expect(others).toEqual([]);
    expect(eventText(event)).toBe('Ann signed off "Acme · Oct 1 – Oct 7"');
    expect(event.at).toBe(new Date(2026, 9, 20, 11, 2).toISOString());
  });

  it("an approval by the client's agent is one line that names the agent and the person", async () => {
    const w = world();
    const { token } = await w.step(
      w.c.timesheetShare.create({ from: "2026-10-01", to: "2026-10-07", title: "Acme · Oct 1 – Oct 7" }),
    );
    await w.step(w.c.timesheetShare.approve({ token, name: "Ann", byAgent: true }));
    expect(await w.sentences()).toEqual(['An agent signed off "Acme · Oct 1 – Oct 7" on behalf of Ann']);
  });
});

/**
 * Stores `count` events of mixed kinds straight in the tables, two to a second, newest last; row ids start with `prefix`.
 * A question and its closing (answered and skipped in turn) are two events that share the question's row.
 */
function store(w: World, { count, user = "u1", prefix = "e" }: { count: number; user?: string; prefix?: string }) {
  const project = user === "u1" ? "p1" : "p9";
  for (let i = 0; i < count; i++) {
    const second = `2026-10-19T10:00:${String(Math.floor(i / 2)).padStart(2, "0")}`;
    const at = `${second}.000${i % 2 ? "Z" : "+00:00"}`;
    const id = `${prefix}${i}`;
    const run = (sql: string, ...values: (string | number | null)[]) => w.db.prepare(sql).run(...values);
    if (i % 5 === 0) {
      run(
        `INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, state, logged_by, created_at, updated_at)
         VALUES (?, ?, ?, '2026-10-19', 30, '', 'draft', 'Flow', ?, ?)`,
        id,
        user,
        project,
        at,
        at,
      );
    } else if (i % 5 === 1) {
      run(
        `INSERT INTO entry_decisions (id, user_id, entry_id, decision, date, project_id, minutes, note, batch_id, decided_at)
         VALUES (?, ?, 'gone', 'rejected', '2026-10-19', ?, 30, '', 'b', ?)`,
        id,
        user,
        project,
        at,
      );
    } else if (i % 5 === 3) {
      const answer = i % 10 === 3 ? "Yes" : null;
      run("UPDATE agent_questions SET answer = ?, closed_at = ? WHERE id = ?", answer, at, `${prefix}${i - 1}`);
    } else if (i % 5 === 4) {
      run(
        `INSERT INTO timesheet_shares (id, user_id, token_hash, token_prefix, title, period_from, period_to, snapshot,
           expires_at, approved_name, approved_at)
         VALUES (?, ?, ?, 'x', 'Week', '2026-10-12', '2026-10-18', '{}', 0, 'Ann', ?)`,
        id,
        user,
        id,
        Date.parse(at) / 1000,
      );
    } else {
      run(
        `INSERT INTO agent_questions (id, user_id, asked_by, question, answers, created_at)
         VALUES (?, ?, 'Flow', 'Which?', '["Yes"]', ?)`,
        id,
        user,
        at,
      );
    }
  }
}

const rowIdOf = (event: InboxEvent) => event.id.split(":").at(-1);
/** "<kind>:<row id>": a question's asked and closed events share the row id. */
const kindAndRowOf = (event: InboxEvent) => event.id.split("|").at(-1);

describe("paging", () => {
  it("gives 25 events of mixed kinds and stored formats as pages of 10, 10 and 5, each event once, in order", async () => {
    const w = world();
    store(w, { count: 25 });

    const pages = await readAll(w.c);

    expect(pages.map((p) => p.length)).toEqual([10, 10, 5]);
    const all = pages.flat();
    const stored = [0, 5, 10, 15, 20].flatMap((i) => [
      `drafted:e${i}`,
      `decided:e${i + 1}`,
      `asked:e${i + 2}`,
      `closed:e${i + 2}`,
      `signedOff:e${i + 4}`,
    ]);
    expect(all.map(kindAndRowOf).sort()).toEqual(stored.sort());
    const answers = all.flatMap((e) => (e.kind === "closed" ? [e.answer] : []));
    expect(answers).toEqual(["Yes", null, "Yes", null, "Yes"]);
    const seconds = Array.from({ length: 25 }, (_, i) => 12 - Math.floor((i + 1) / 2));
    expect(all.map((e) => new Date(e.at).getUTCSeconds())).toEqual(seconds);
    // In one millisecond, what the agent did (a draft) comes before what followed (a decision).
    expect(all.slice(-2).map(rowIdOf)).toEqual(["e1", "e0"]);
  });

  it("an event added between two pages repeats and hides none", async () => {
    const w = world();
    store(w, { count: 25 });
    const pages = await readAll(w.c, () =>
      w.db.exec(`INSERT INTO agent_questions (id, user_id, asked_by, question, answers, created_at)
        VALUES ('late', 'u1', 'Flow', 'New?', '["Yes"]', '2026-10-20T10:00:00.000Z')`),
    );
    expect(pages.map((p) => p.length)).toEqual([10, 10, 5]);
    expect(new Set(pages.flat().map((e) => e.id)).size).toBe(25);
    expect(rowIdOf((await w.events())[0])).toBe("late");
  });

  it("never holds another account's events, also with a cursor from the other account's log", async () => {
    const w = world();
    store(w, { count: 25, user: "u2", prefix: "x" });
    expect(await w.events()).toEqual([]);
    store(w, { count: 5, prefix: "mine" });

    const { nextCursor } = await w.callerFor("u2").agentLog.list({});
    expect(nextCursor).not.toBeNull();
    const { items } = await w.c.agentLog.list({ cursor: nextCursor });

    expect(items.map(kindAndRowOf).sort()).toEqual([
      "asked:mine2",
      "closed:mine2",
      "decided:mine1",
      "drafted:mine0",
      "signedOff:mine4",
    ]);
    const theirs = (await readAll(w.callerFor("u2"))).flat();
    expect(theirs.filter((e) => e.kind === "closed")).toHaveLength(5);
    expect(theirs.every((e) => rowIdOf(e)?.startsWith("x"))).toBe(true);
  });
});

describe("the log card", () => {
  const asked: InboxEvent = {
    kind: "asked",
    id: "1",
    at: "2026-10-20T10:00:00.000Z",
    agent: "Flow",
    question: "Which?",
  };

  it("says so when nothing happened yet, without a Show more button", () => {
    const markup = card([]);
    expect(words(markup)).toBe(`What the agents did ${EMPTY}`);
    expect(markup).not.toContain("<button");
  });

  it("offers Show more only while another page exists, and has it off while that loads", () => {
    expect(card([asked])).not.toContain("<button");
    expect(words(card([asked], { hasMore: true }))).toMatch(/Show more$/);
    expect(card([asked], { hasMore: true })).not.toContain('disabled=""');
    expect(card([asked], { hasMore: true, isLoadingMore: true })).toContain('disabled=""');
  });

  it("shows markup and Markdown from an agent or a client as the characters typed", () => {
    const markup = card([
      { ...asked, agent: "<u>Flow</u>", question: "<b>x</b> [open](https://x.invalid)" },
      { kind: "signedOff", id: "2", at: asked.at, name: "<i>Ann</i>", title: "**Week**", byAgent: false },
    ]);
    expect(words(markup)).toContain("&lt;u&gt;Flow&lt;/u&gt; asked: &lt;b&gt;x&lt;/b&gt; [open](https://x.invalid)");
    expect(words(markup)).toContain("&lt;i&gt;Ann&lt;/i&gt; signed off &quot;**Week**&quot;");
    expect(markup).not.toMatch(/<(a|b|i|u|strong)[\s>]/);
  });

  it("writes the time as Today, the weekday for the six days before, then the date", () => {
    const at = (month: number, day: number, hour: number, minute: number) =>
      eventTime(new Date(2026, month, day, hour, minute).toISOString(), DAY);
    expect(at(9, 20, 11, 32)).toBe("Today 11:32");
    expect(at(9, 20, 0, 5)).toBe("Today 00:05");
    expect(at(9, 19, 23, 59)).toBe("Mon 23:59");
    expect(at(9, 14, 17, 15)).toBe("Wed 17:15");
    expect(at(9, 13, 17, 15)).toBe("Oct 13, 2026");
    expect(at(9, 1, 9, 0)).toBe("Oct 1, 2026");
  });
});
