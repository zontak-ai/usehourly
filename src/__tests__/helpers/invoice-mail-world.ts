import { vi } from "vitest";

import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { memoryRateLimit } from "./memory-rate-limit";

const createCaller = createCallerFactory(appRouter);

/** The secret that signs the stop-emails links in the mail journeys. */
export const SECRET = "test-secret-for-signing";
/** The app address every mail link starts with. */
export const APP = "https://usehourly.app";
/** An account created long ago (past the first-day rule). */
export const OLD = new Date("2020-01-01T00:00:00Z");
/** When the owners confirmed their email address. */
export const VERIFIED = new Date("2020-01-02T00:00:00Z");

type Owner = {
  id: string;
  email: string;
  email_verified_at: Date | null;
  email_bounced_at: Date | null;
  is_demo: boolean;
  created_at: Date;
  token_version: number;
};

/** A stored invoice row as the mail code reads it. */
export type Inv = {
  id: string;
  user_id: string;
  number: string;
  client_id: string | null;
  due_date: string | null;
  paid_date: string | null;
  total_cents: number;
  snapshot: string;
  remind_overdue: boolean;
  reminders_sent: number;
};

/**
 * A fake database, mailer and caller for the invoice mail journeys: owners, invoices, clients, links and sent mail
 * in memory. The test file mocks `@/lib/prisma` and `@/lib/features` itself (vi.mock only works there).
 */
export function invoiceMailWorld() {
  const owners: Record<string, Owner> = {
    u1: {
      id: "u1",
      token_version: 0,
      email: "ada@example.com",
      email_verified_at: VERIFIED,
      email_bounced_at: null,
      is_demo: false,
      created_at: OLD,
    },
    u2: {
      id: "u2",
      token_version: 0,
      email: "bob@example.com",
      email_verified_at: VERIFIED,
      email_bounced_at: null,
      is_demo: false,
      created_at: OLD,
    },
    unverified: {
      id: "unverified",
      token_version: 0,
      email: "n@example.com",
      email_verified_at: null,
      email_bounced_at: null,
      is_demo: false,
      created_at: OLD,
    },
    fresh: {
      id: "fresh",
      token_version: 0,
      email: "f@example.com",
      email_verified_at: VERIFIED,
      email_bounced_at: null,
      is_demo: false,
      created_at: new Date(),
    },
    demo: {
      id: "demo",
      token_version: 0,
      email: "d@demo.invalid",
      email_verified_at: null,
      email_bounced_at: null,
      is_demo: true,
      created_at: OLD,
    },
    bounced: {
      id: "bounced",
      token_version: 0,
      email: "b@example.com",
      email_verified_at: VERIFIED,
      email_bounced_at: new Date(),
      is_demo: false,
      created_at: OLD,
    },
  };
  const snapshot = (name: string) => JSON.stringify({ seller: { name } });
  const inv = (id: string, user_id: string, client_id: string | null, extra: Partial<Inv> = {}): Inv => ({
    id,
    user_id,
    number: `INV-2026-${id}`,
    client_id,
    due_date: "2026-10-10",
    paid_date: null,
    total_cents: 54_000,
    snapshot: snapshot(owners[user_id]?.id === "u1" ? "Ada Makes Sites" : "Someone Else"),
    remind_overdue: false,
    reminders_sent: 0,
    ...extra,
  });
  const invoices: Inv[] = [
    inv("a", "u1", "c1"),
    inv("b", "u1", "c2"), // client without an email address
    inv("c", "u2", "c3"), // another account's invoice
    inv("d", "u1", "c1", { due_date: null }), // no due date
    inv("e", "unverified", "c4"),
    inv("f", "fresh", "c5"),
    inv("g", "demo", "c6"),
    inv("h", "bounced", "c7"),
  ];
  const clients = [
    { id: "c1", user_id: "u1", name: "Acme", email: "AP@Acme.com" },
    { id: "c2", user_id: "u1", name: "NoMail Co", email: null },
    { id: "c3", user_id: "u2", name: "Acme again", email: "ap@acme.com" }, // the same address, another sender
    { id: "c4", user_id: "unverified", name: "X", email: "x@x.co" },
    { id: "c5", user_id: "fresh", name: "X", email: "x2@x.co" },
    { id: "c6", user_id: "demo", name: "X", email: "x3@x.co" },
    { id: "c7", user_id: "bounced", name: "X", email: "x4@x.co" },
  ];
  const suppressed = new Map<string, string>();
  const links: {
    id: string;
    user_id: string;
    invoice_id: string;
    token_hash: string;
    expires_at: number;
    revoked_at: number | null;
  }[] = [];
  const emails: { user_id: string; invoice_id: string; to_email: string; kind: string; created_at: Date }[] = [];
  const limiter = memoryRateLimit();
  let n = 0;
  const sent: {
    to: string;
    subject: string;
    text: string;
    html?: string;
    fromName?: string;
    replyTo?: string;
    headers?: Record<string, string>;
  }[] = [];
  const flags = { mailerOn: true, failing: false };
  /** Owners' stored IANA time zones (most owners have none). */
  const timezones: Record<string, string | null> = {};
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => {
      const val = row[k];
      if (v && typeof v === "object" && "gt" in v) return (val as number) > (v as { gt: number }).gt;
      if (v && typeof v === "object" && "lt" in v)
        return typeof val === "string" ? val < (v as { lt: string }).lt : false;
      return val === v;
    });
  const prisma = {
    rateLimit: limiter.rateLimit,
    authUser: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => owners[where.id] ?? null),
      findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => owners[id]).map((id) => ({ id, timezone: timezones[id] ?? null })),
      ),
    },
    invoice: {
      findFirst: vi.fn(
        async ({ where }: { where: { id: string; user_id: string } }) =>
          invoices.find((i) => i.id === where.id && i.user_id === where.user_id) ?? null,
      ),
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        invoices.filter((i) => {
          const w = where as {
            remind_overdue: boolean;
            paid_date: null;
            due_date: { lt: string };
            reminders_sent: { lt: number };
          };
          return (
            i.remind_overdue === w.remind_overdue &&
            i.paid_date === w.paid_date &&
            i.due_date !== null &&
            i.due_date < w.due_date.lt &&
            i.reminders_sent < w.reminders_sent.lt
          );
        }),
      ),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Inv> }) => {
        const hit = invoices.filter((i) => matches(i as unknown as Record<string, unknown>, where));
        for (const i of hit) Object.assign(i, data);
        return { count: hit.length };
      }),
    },
    client: {
      findFirst: vi.fn(
        async ({ where }: { where: { id: string; user_id: string } }) =>
          clients.find((c) => c.id === where.id && c.user_id === where.user_id) ?? null,
      ),
    },
    emailSuppression: {
      findUnique: vi.fn(async ({ where }: { where: { email: string } }) =>
        suppressed.has(where.email) ? { email: where.email } : null,
      ),
      upsert: vi.fn(
        async ({ where, create }: { where: { email: string }; create: { email: string; reason: string } }) => {
          if (!suppressed.has(where.email)) suppressed.set(where.email, create.reason);
        },
      ),
    },
    invoiceLink: {
      count: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) => links.filter((l) => matches(l as never, where)).length,
      ),
      create: vi.fn(
        async ({ data }: { data: { user_id: string; invoice_id: string; token_hash: string; expires_at: number } }) => {
          const row = { id: `l${++n}`, revoked_at: null, ...data };
          links.push(row);
          return { id: row.id };
        },
      ),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: { revoked_at: number } }) => {
        const hit = links.filter((l) => l.id === where.id);
        for (const l of hit) l.revoked_at = data.revoked_at;
        return { count: hit.length };
      }),
    },
    invoiceEmail: {
      create: vi.fn(async ({ data }: { data: (typeof emails)[number] }) => {
        emails.push({ ...data, created_at: new Date() });
      }),
      findMany: vi.fn(async ({ where }: { where: { user_id: string; invoice_id: string } }) =>
        emails.filter((e) => e.user_id === where.user_id && e.invoice_id === where.invoice_id).reverse(),
      ),
    },
  };
  const mailer = () =>
    flags.mailerOn
      ? {
          send: async (m: (typeof sent)[number]) => {
            if (flags.failing) throw new Error("raw provider error: key re_secret123 rejected");
            sent.push(m);
          },
        }
      : null;
  const as = (id: string | null) =>
    createCaller({
      session: id ? ({ user: { id }, expires: "" } as never) : null,
      prisma: prisma as never,
      mailer: mailer(),
      baseUrl: APP,
    } as never);
  return { owners, invoices, clients, suppressed, links, emails, sent, flags, timezones, limiter, prisma, mailer, as };
}

/** What `invoiceMailWorld()` returns. */
export type InvoiceMailWorld = ReturnType<typeof invoiceMailWorld>;
