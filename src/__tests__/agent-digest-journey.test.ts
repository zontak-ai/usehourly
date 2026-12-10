import { PrismaD1 } from "@prisma/adapter-d1";
import { PrismaClient } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AGENT_DIGEST_MAX_ROWS } from "@/lib/agent-digest-email";
import type { MailMessage } from "@/lib/mailer";
import { agentDigestOffToken } from "@/lib/reminder-token";
import { runAgentDigests } from "@/server/agent-digest";

import { fakeD1 } from "./helpers/fake-d1";
import { logLines } from "./helpers/log-lines";

const APP = "https://usehourly.app";

type U = {
  id: string;
  name: string | null;
  email: string;
  timezone: string | null;
  agent_digest: boolean;
  agent_digest_day: string | null;
  agent_digest_sent_at: Date | null;
  is_demo: boolean;
  email_verified_at: Date | null;
  email_bounced_at: Date | null;
};
type E = {
  user_id: string;
  date: string;
  minutes: number;
  note: string;
  logged_by: string | null;
  created_at: Date;
  project: { name: string; client: { name: string } };
};

// Saturday 2026-11-28 23:30 UTC = 18:30 in New York (winter time), 17:30 an hour earlier.
const EVENING = new Date("2026-11-28T23:30:00Z");
const BEFORE_EVENING = new Date("2026-11-28T22:30:00Z");
const NEXT_EVENING = new Date("2026-11-29T23:30:00Z");
const YESTERDAY_EVENING = new Date("2026-11-27T23:30:00Z");

const person = (id: string, over: Partial<U> = {}): U => ({
  id,
  name: `Person ${id}`,
  email: `${id}@example.com`,
  timezone: "America/New_York",
  agent_digest: true,
  agent_digest_day: "2026-11-27",
  agent_digest_sent_at: YESTERDAY_EVENING,
  is_demo: false,
  email_verified_at: new Date("2026-01-01"),
  email_bounced_at: null,
  ...over,
});

const entry = (user_id: string, over: Partial<E> = {}): E => ({
  user_id,
  date: "2026-11-28",
  minutes: 90,
  note: "Fixed the header",
  logged_by: "Claude",
  created_at: new Date("2026-11-28T20:00:00Z"),
  project: { name: "Site", client: { name: "Acme" } },
  ...over,
});

type Where = Record<string, unknown> & { OR?: Record<string, unknown>[] };

/** One field condition as Prisma reads it: a plain value (null included), `{ not }` or `{ gt, lte }`. */
function fieldMatches(value: unknown, cond: unknown): boolean {
  if (cond === null || typeof cond !== "object") return value === cond;
  if (cond instanceof Date) return +(value as Date) === +cond;
  const c = cond as { not?: unknown; gt?: string | Date; lte?: Date };
  if ("not" in c && (value ?? null) === (c.not ?? null)) return false;
  if (c.gt !== undefined && !((value as string | Date) > c.gt)) return false;
  if (c.lte !== undefined && !((value as Date) <= c.lte)) return false;
  return true;
}

/** Filters only on the `where` it is given, so a condition dropped from the code is not filled in by the fake. */
const matchesWhere = (row: object, where: Where): boolean =>
  Object.entries(where).every(
    ([key, cond]) => key === "OR" || fieldMatches((row as Record<string, unknown>)[key], cond),
  );

function fakeDb(users: U[], entries: E[]) {
  const findEntries = vi.fn(async ({ where }: { where: Where }) =>
    entries.filter((e) => matchesWhere(e, where)).map((e) => ({ ...e })),
  );
  return {
    findEntries,
    prisma: {
      authUser: {
        findMany: vi.fn(async ({ where, take }: { where: Where; take: number }) =>
          users
            .filter((u) => matchesWhere(u, where))
            .sort((a, b) => (a.id < b.id ? -1 : 1))
            .slice(0, take)
            .map((u) => ({ ...u })),
        ),
        updateMany: vi.fn(async ({ where, data }: { where: Where; data: Partial<U> }) => {
          const u = users.find((x) => x.id === where.id);
          if (!u || !matchesWhere(u, where)) return { count: 0 };
          if (where.OR && !where.OR.some((c) => matchesWhere(u, c))) return { count: 0 };
          Object.assign(u, data);
          return { count: 1 };
        }),
      },
      timeEntry: { findMany: findEntries },
    },
  };
}

function mailbox(failing = false) {
  const sent: MailMessage[] = [];
  return {
    sent,
    mailer: {
      send: vi.fn(async (m: MailMessage) => {
        if (failing) throw new Error("the email service refused the message (500)");
        sent.push(m);
      }),
    },
  };
}

const run = (db: ReturnType<typeof fakeDb>, mailer: ReturnType<typeof mailbox>["mailer"], now: Date) =>
  runAgentDigests({ prisma: db.prisma as never, mailer, now, appUrl: APP, secret: "s" });

describe("the evening email of AI-logged time", () => {
  let errors: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => errors.mockRestore());

  it("sends the token rows once, in the evening, and never the app's own rows", async () => {
    const users = [person("ada")];
    const db = fakeDb(users, [
      entry("ada", { note: "Header" }),
      entry("ada", { note: "Footer", minutes: 45 }),
      entry("ada", { note: "By hand", logged_by: null }),
    ]);
    const box = mailbox();

    expect(await run(db, box.mailer, BEFORE_EVENING)).toEqual({ considered: 1, due: 0, sent: 0, failed: 0 });
    expect(box.sent).toHaveLength(0);

    expect(await run(db, box.mailer, EVENING)).toEqual({ considered: 1, due: 1, sent: 1, failed: 0 });
    expect(box.sent).toHaveLength(1);
    const mail = box.sent[0];
    expect(mail.to).toBe("ada@example.com");
    expect(mail.subject).toBe("Your AI logged 2 entries today");
    expect(mail.text).toContain("Acme · Site");
    expect(mail.text).toContain("1:30 · Header · Logged by Claude");
    expect(mail.text).toContain("0:45 · Footer · Logged by Claude");
    expect(mail.text).not.toContain("By hand");
    expect(mail.text).toContain(`${APP}/dashboard/month?date=2026-11-28`);
    const query = `u=ada&t=${encodeURIComponent(await agentDigestOffToken("s", "ada"))}`;
    expect(mail.text).toContain(`${APP}/agent-digest/off?${query}`);
    expect(mail.headers).toEqual({
      "List-Unsubscribe": `<${APP}/api/agent-digest/off?${query}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(users[0]).toMatchObject({ agent_digest_day: "2026-11-28", agent_digest_sent_at: EVENING });

    // the claim holds: a second run in the same hour sends nothing
    expect(await run(db, box.mailer, EVENING)).toEqual({ considered: 1, due: 0, sent: 0, failed: 0 });
    expect(box.sent).toHaveLength(1);
  });

  it("is on for a new account that never chose, and only counts people who may get it", async () => {
    const fresh = person("a-new"); // the schema and migration 0044 default the column to on
    const users = [
      fresh,
      person("b-off", { agent_digest: false }),
      person("c-demo", { is_demo: true }),
      person("d-unverified", { email_verified_at: null }),
      person("e-bounced", { email_bounced_at: new Date("2026-11-01") }),
      person("f-nozone", { timezone: null }),
      person("g-badzone", { timezone: "Mars/Olympus" }),
    ];
    const entries = users.map((u) => entry(u.id));
    const box = mailbox();
    const result = await run(fakeDb(users, entries), box.mailer, EVENING);
    expect(result).toMatchObject({ due: 1, sent: 1, failed: 0 });
    expect(box.sent.map((m) => m.to)).toEqual(["a-new@example.com"]);
    expect(users.find((u) => u.id === "a-new")?.agent_digest).toBe(true);
  });

  it("the migrated database turns the evening email on for a row that never chose, and the run considers it", async () => {
    const { db, DB } = fakeD1();
    const prisma = new PrismaClient({ adapter: new PrismaD1(DB as never) });
    db.exec("INSERT INTO auth_users (id, email, password_hash) VALUES ('fresh', 'fresh@example.com', 'x')");
    expect(db.prepare("SELECT agent_digest AS on_ FROM auth_users WHERE id = 'fresh'").get()?.on_).toBe(1);
    await prisma.authUser.update({
      where: { id: "fresh" },
      data: { timezone: "America/New_York", email_verified_at: new Date("2026-01-01") },
    });
    const stored = await prisma.authUser.findUniqueOrThrow({ where: { id: "fresh" } });
    expect(stored.agent_digest).toBe(true);
    const box = mailbox();
    const result = await runAgentDigests({ prisma, mailer: box.mailer, now: EVENING, appUrl: APP, secret: "s" });
    expect(result).toMatchObject({ considered: 1, due: 1, sent: 0, failed: 0 });
    const after = await prisma.authUser.findUniqueOrThrow({ where: { id: "fresh" } });
    expect(after.agent_digest_day).toBe("2026-11-28");
  });

  it("first window: starts the clock without listing older entries, then sends only what came later", async () => {
    const users = [person("ada", { agent_digest_day: null, agent_digest_sent_at: null })];
    const early = entry("ada", { note: "Earlier", created_at: new Date("2026-11-28T15:00:00Z") });
    const entries = [early];
    const db = fakeDb(users, entries);
    const box = mailbox();

    expect(await run(db, box.mailer, EVENING)).toMatchObject({ due: 1, sent: 0, failed: 0 });
    expect(box.sent).toHaveLength(0);
    expect(users[0]).toMatchObject({ agent_digest_day: "2026-11-28", agent_digest_sent_at: EVENING });

    entries.push(entry("ada", { note: "Later", date: "2026-11-29", created_at: new Date("2026-11-29T15:00:00Z") }));
    expect(await run(db, box.mailer, NEXT_EVENING)).toMatchObject({ due: 1, sent: 1 });
    expect(box.sent[0].text).toContain("Later");
    expect(box.sent[0].text).not.toContain("Earlier");
  });

  it("puts the claim back and logs agent_digest_failed when the mailer throws; the next run sends", async () => {
    const users = [person("ada")];
    const db = fakeDb(users, [entry("ada")]);
    const bad = mailbox(true);
    expect(await run(db, bad.mailer, EVENING)).toEqual({ considered: 1, due: 1, sent: 0, failed: 1 });
    expect(users[0]).toMatchObject({ agent_digest_day: "2026-11-27", agent_digest_sent_at: YESTERDAY_EVENING });
    const lines = logLines(errors as never, "agent_digest_failed") as unknown as { userId: string; error: unknown }[];
    expect(lines).toHaveLength(1);
    expect(lines[0].userId).toBe("ada");
    expect(lines[0].error).toBeTruthy();

    const good = mailbox();
    expect(await run(db, good.mailer, EVENING)).toMatchObject({ sent: 1, failed: 0 });
    expect(good.sent).toHaveLength(1);
  });

  it("claims the day without an email when the AI logged nothing", async () => {
    const users = [person("ada")];
    const box = mailbox();
    const result = await run(fakeDb(users, [entry("ada", { logged_by: null })]), box.mailer, EVENING);
    expect(result).toEqual({ considered: 1, due: 1, sent: 0, failed: 0 });
    expect(box.sent).toHaveLength(0);
    expect(users[0]).toMatchObject({ agent_digest_day: "2026-11-28", agent_digest_sent_at: EVENING });
  });

  it("never shows another account's token entries", async () => {
    const users = [person("ada"), person("bob")];
    const entries = [entry("ada", { note: "Ada's work" }), entry("bob", { note: "Bob's secret client work" })];
    const box = mailbox();
    await run(fakeDb(users, entries), box.mailer, EVENING);
    const forAda = box.sent.find((m) => m.to === "ada@example.com");
    const forBob = box.sent.find((m) => m.to === "bob@example.com");
    expect(forAda?.text).toContain("Ada's work");
    expect(forAda?.text).not.toContain("Bob's secret");
    expect(forAda?.html).not.toContain("Bob's secret");
    expect(forBob?.text).not.toContain("Ada's work");
  });

  it("lists 50 rows and says how many more are on Today", async () => {
    const users = [person("ada")];
    const many = Array.from({ length: AGENT_DIGEST_MAX_ROWS + 1 }, (_, i) => entry("ada", { note: `Task ${i}` }));
    const box = mailbox();
    await run(fakeDb(users, many), box.mailer, EVENING);
    const text = box.sent[0].text as string;
    expect(box.sent[0].subject).toBe("Your AI logged 51 entries today");
    expect(text.match(/Logged by Claude/g)).toHaveLength(50);
    expect(text).toContain("and 1 more on Today");
  });
});
