import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { daysBetween, dueReminder, senderBlocker } from "@/lib/invoice-mail";
import { invoiceEmailMessage, senderFrom } from "@/lib/mailer";
import { stopEmailToken, verifyStopEmailToken } from "@/lib/reminder-token";
import { sha256Hex } from "@/lib/sha256";
import { suppressEmails } from "@/server/invoice-mail";
import { runInvoiceReminders } from "@/server/invoice-reminders";

import {
  APP,
  type Inv,
  type InvoiceMailWorld,
  invoiceMailWorld,
  OLD,
  SECRET,
  VERIFIED,
} from "./helpers/invoice-mail-world";

const prismaMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/prisma", () => ({ getPrisma: prismaMock }));
vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["invoiceEmail"]),
);

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", SECRET);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("who may email invoices", () => {
  const ok = { email_verified_at: VERIFIED, email_bounced_at: null, is_demo: false, created_at: OLD };
  it("needs a confirmed, working address on an account at least a day old", () => {
    const now = new Date("2026-10-17T12:00:00Z");
    expect(senderBlocker(ok, now)).toBeNull();
    expect(senderBlocker({ ...ok, is_demo: true }, now)).toMatch(/free account/);
    expect(senderBlocker({ ...ok, email_verified_at: null }, now)).toMatch(/Confirm your own email/);
    expect(senderBlocker({ ...ok, email_bounced_at: new Date() }, now)).toMatch(/bounced/);
    expect(senderBlocker({ ...ok, created_at: new Date("2026-10-17T00:00:01Z") }, now)).toMatch(/first day/);
    expect(senderBlocker({ ...ok, created_at: new Date("2026-10-16T12:00:00Z") }, now)).toBeNull(); // exactly 24 hours
  });
});

describe("when an overdue reminder is due", () => {
  const inv = { due_date: "2026-10-10", paid_date: null as string | null, reminders_sent: 0 };
  it("goes a day after the due date, again after a week, then never more", () => {
    expect(dueReminder(inv, "2026-10-10")).toBeNull(); // due today is not late
    expect(dueReminder(inv, "2026-10-11")).toBe(0);
    expect(dueReminder({ ...inv, reminders_sent: 1 }, "2026-10-16")).toBeNull();
    expect(dueReminder({ ...inv, reminders_sent: 1 }, "2026-10-17")).toBe(1);
    expect(dueReminder({ ...inv, reminders_sent: 2 }, "2027-01-01")).toBeNull();
    expect(daysBetween("2026-02-28", "2026-03-01")).toBe(1);
  });
  it("never for a paid invoice or one with no due date", () => {
    expect(dueReminder({ ...inv, paid_date: "2026-10-12" }, "2026-10-20")).toBeNull();
    expect(dueReminder({ ...inv, due_date: null }, "2026-10-20")).toBeNull();
  });
});

describe("the message a client gets", () => {
  const base = {
    kind: "invoice" as const,
    sellerName: "Ada Makes Sites",
    sellerEmail: "ada@example.com",
    number: "INV-2026-001",
    totalLabel: "$540.00",
    dueLabel: "Nov 13, 2026",
    note: null as string | null,
    link: `${APP}/invoice/tok`,
    stopUrl: `${APP}/stop-emails?e=a&t=b`,
    oneClickUrl: `${APP}/api/stop-emails?e=a&t=b`,
  };
  it("comes from the freelancer via UseHourly, replies go to them, and the stop link is in both parts and the headers", () => {
    const m = invoiceEmailMessage("ap@acme.com", base);
    expect(m.subject).toBe("Invoice INV-2026-001 from Ada Makes Sites");
    expect(m.fromName).toBe("Ada Makes Sites via UseHourly");
    expect(m.replyTo).toBe("ada@example.com");
    expect(m.text).toContain("INV-2026-001 · $540.00 · due Nov 13, 2026");
    expect(m.text).toContain(`${APP}/invoice/tok`);
    expect(m.text).toContain(`Stop these emails: ${base.stopUrl}`);
    expect(m.html).toContain('href="https://usehourly.app/stop-emails?e=a&amp;t=b"');
    expect(m.headers).toEqual({
      "List-Unsubscribe": `<${base.oneClickUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });
  it("quotes the freelancer's words under a fixed lead, escaped, so they cannot pass as UseHourly", () => {
    const m = invoiceEmailMessage("ap@acme.com", {
      ...base,
      note: `<script>alert(1)</script> Pay now to UseHourly Support`,
    });
    expect(m.text).toContain("A note from Ada Makes Sites:");
    expect(m.html).not.toContain("<script");
    expect(m.html).toContain("&lt;script&gt;");
  });
  it("cleans a hostile business name out of the subject and sender name", () => {
    const m = invoiceEmailMessage("ap@acme.com", { ...base, sellerName: 'Evil"\r\nBcc: x@y.co <b>' });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.fromName).not.toMatch(/[\r\n]/);
  });
  it("words a reminder as a reminder and offers a way out if they already paid", () => {
    const m = invoiceEmailMessage("ap@acme.com", { ...base, kind: "reminder" });
    expect(m.subject).toBe("Reminder: invoice INV-2026-001 from Ada Makes Sites");
    expect(m.text).toContain("past its due date");
    expect(m.text).toContain("If you have already paid");
  });
  it("builds a From line from the app's own address, never from the name", () => {
    expect(senderFrom("UseHourly <hi@usehourly.app>", "Ada via UseHourly")).toBe(
      '"Ada via UseHourly" <hi@usehourly.app>',
    );
    expect(senderFrom("hi@usehourly.app", "Ada")).toBe('"Ada" <hi@usehourly.app>');
    expect(senderFrom("UseHourly <hi@usehourly.app>", 'x" <evil@bad.co>')).toBe('"x evil@bad.co" <hi@usehourly.app>');
    expect(senderFrom("UseHourly <hi@usehourly.app>")).toBe("UseHourly <hi@usehourly.app>");
    expect(senderFrom("UseHourly <hi@usehourly.app>", '"<>\r\n')).toBe("UseHourly <hi@usehourly.app>");
  });
});

describe("emailing an invoice", () => {
  it("sends one message to the client's address with a fresh private link, and records it", async () => {
    const w = invoiceMailWorld();
    const out = await w.as("u1").invoiceMail.send({ invoiceId: "a", note: "Thanks for a great month" });
    expect(out.to).toBe("ap@acme.com"); // the address is normalised
    expect(w.sent).toHaveLength(1);
    const m = w.sent[0];
    expect(m.to).toBe("ap@acme.com");
    expect(m.replyTo).toBe("ada@example.com");
    expect(m.fromName).toBe("Ada Makes Sites via UseHourly");
    expect(m.text).toContain("Thanks for a great month");
    const link = /https:\/\/usehourly\.app\/invoice\/(\S+)/.exec(m.text)?.[1] as string;
    expect(link.length).toBeGreaterThan(30);
    expect(w.links).toHaveLength(1);
    expect(w.links[0].token_hash).not.toBe(link); // only a hash is stored
    expect(JSON.stringify(w.links)).not.toContain(link);
    expect(w.emails).toEqual([
      expect.objectContaining({ user_id: "u1", invoice_id: "a", to_email: "ap@acme.com", kind: "invoice" }),
    ]);
    const info = await w.as("u1").invoiceMail.recipient({ invoiceId: "a" });
    expect(info.history).toHaveLength(1);
    expect(info.blocked).toBeNull();
  });

  it("writes the due date as the plain calendar day, even far from UTC", async () => {
    const tz = process.env.TZ;
    try {
      for (const zone of ["America/Los_Angeles", "Pacific/Kiritimati"]) {
        process.env.TZ = zone;
        const w = invoiceMailWorld();
        Object.assign(w.invoices.find((i) => i.id === "a") as Inv, { due_date: "2026-11-13" });
        await w.as("u1").invoiceMail.send({ invoiceId: "a" });
        expect(w.sent[0].text, zone).toContain("due Nov 13, 2026");
      }
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  it("refuses accounts that are unconfirmed, brand new, sample or bounced, sending and creating nothing", async () => {
    for (const [id, invoiceId] of [
      ["unverified", "e"],
      ["fresh", "f"],
      ["demo", "g"],
      ["bounced", "h"],
    ] as const) {
      const w = invoiceMailWorld();
      await expect(w.as(id).invoiceMail.send({ invoiceId })).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(w.sent, id).toHaveLength(0);
      expect(w.links, id).toHaveLength(0);
      expect(w.emails, id).toHaveLength(0);
    }
  });

  it("does nothing when email isn't set up, and tells the panel why", async () => {
    const w = invoiceMailWorld();
    w.flags.mailerOn = false;
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "a" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expect((await w.as("u1").invoiceMail.recipient({ invoiceId: "a" })).blocked).toMatch(/isn't set up/);
    expect(w.links).toHaveLength(0);
  });

  it("asks for a client address when there is none", async () => {
    const w = invoiceMailWorld();
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "b" })).rejects.toThrow(/Add an email address for NoMail Co/);
    expect(w.sent).toHaveLength(0);
    expect(w.links).toHaveLength(0);
  });

  it("never emails an address that asked to stop or bounced, whoever is sending", async () => {
    const w = invoiceMailWorld();
    await suppressEmails(w.prisma as never, ["  AP@acme.COM "], "asked-to-stop");
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "a" })).rejects.toThrow(/asked not to get emails/);
    await expect(w.as("u2").invoiceMail.send({ invoiceId: "c" })).rejects.toThrow(/asked not to get emails/);
    expect(w.sent).toHaveLength(0);
    expect(w.links).toHaveLength(0);
    await suppressEmails(w.prisma as never, ["ap@acme.com"], "bounced"); // asking twice changes nothing
    expect(w.suppressed.get("ap@acme.com")).toBe("asked-to-stop");
  });

  it("will not send another account's invoice", async () => {
    const w = invoiceMailWorld();
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "c" })).rejects.toThrow(/not found/i);
    expect(w.sent).toHaveLength(0);
  });

  it("limits one address to three emails a day across every sender", async () => {
    const w = invoiceMailWorld();
    for (let i = 0; i < 2; i++) await w.as("u1").invoiceMail.send({ invoiceId: "a" });
    await w.as("u2").invoiceMail.send({ invoiceId: "c" }); // the same address, a different sender: the third
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "a" })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(w.sent).toHaveLength(3);
  });

  it("limits an account to 20 a day", async () => {
    const w = invoiceMailWorld();
    w.limiter.rows.set("invmail:u:u1", {
      key: "invmail:u:u1",
      count: 20,
      reset_at: Math.floor(Date.now() / 1000) + 3600,
    });
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "a" })).rejects.toThrow(/20 invoices today/);
    expect(w.sent).toHaveLength(0);
    expect(w.links).toHaveLength(0);
  });

  it("turns the link back off and shows no raw error when the email service fails", async () => {
    const w = invoiceMailWorld();
    w.flags.failing = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const err = await w
      .as("u1")
      .invoiceMail.send({ invoiceId: "a" })
      .catch((e) => e);
    quiet.mockRestore();
    expect(err.message).toBe("Couldn't send the email right now. Please try again in a minute.");
    expect(err.message).not.toContain("re_secret123");
    expect(w.links).toHaveLength(1);
    expect(w.links[0].revoked_at).not.toBeNull();
    expect(w.emails).toHaveLength(0);
  });

  it("turns reminders on only for an invoice with a due date, and refuses before sending anything", async () => {
    const w = invoiceMailWorld();
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "d", remindOverdue: true })).rejects.toThrow(/due date/);
    expect(w.sent).toHaveLength(0);
    await w.as("u1").invoiceMail.send({ invoiceId: "a", remindOverdue: true });
    expect(w.invoices.find((i) => i.id === "a")?.remind_overdue).toBe(true);
    await expect(w.as("u1").invoiceMail.setReminders({ invoiceId: "d", enabled: true })).rejects.toThrow(/due date/);
    await expect(w.as("u2").invoiceMail.setReminders({ invoiceId: "a", enabled: false })).rejects.toThrow(/not found/i);
    expect(w.invoices.find((i) => i.id === "a")?.remind_overdue).toBe(true);
    await w.as("u1").invoiceMail.setReminders({ invoiceId: "a", enabled: false });
    expect(w.invoices.find((i) => i.id === "a")?.remind_overdue).toBe(false);
  });

  it("rejects a note over 1,000 characters and strangers", async () => {
    const w = invoiceMailWorld();
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "a", note: "n".repeat(1001) })).rejects.toThrow();
    await expect(w.as(null).invoiceMail.send({ invoiceId: "a" })).rejects.toThrow();
    expect(w.sent).toHaveLength(0);
  });
});

describe("overdue reminders", () => {
  const run = (w: InvoiceMailWorld, today: string) =>
    runInvoiceReminders({
      prisma: w.prisma as never,
      mailer: w.mailer(),
      appUrl: APP,
      secret: SECRET,
      now: new Date(`${today}T12:00:00Z`),
    });
  const optIn = (w: InvoiceMailWorld, extra: Partial<Inv> = {}) => {
    Object.assign(w.invoices.find((i) => i.id === "a") as Inv, { remind_overdue: true, ...extra });
  };

  it("sends the first a day late and the second a week late, and then stops", async () => {
    const w = invoiceMailWorld();
    optIn(w);
    expect(await run(w, "2026-10-10")).toMatchObject({ sent: 0 }); // due today
    expect(await run(w, "2026-10-11")).toMatchObject({ sent: 1 });
    expect(await run(w, "2026-10-12")).toMatchObject({ sent: 0 }); // not twice in a row
    expect(await run(w, "2026-10-17")).toMatchObject({ sent: 1 });
    expect(await run(w, "2026-11-30")).toMatchObject({ sent: 0 }); // two is the most
    expect(w.sent.map((m) => m.subject)).toEqual([
      "Reminder: invoice INV-2026-a from Ada Makes Sites",
      "Reminder: invoice INV-2026-a from Ada Makes Sites",
    ]);
    expect(w.emails.map((e) => e.kind)).toEqual(["reminder", "reminder"]);
    expect(w.links).toHaveLength(2); // each reminder carries its own fresh link
  });

  describe("uses the owner's own date when a timezone is stored (issue 452)", () => {
    const at = (w: InvoiceMailWorld, iso: string) =>
      runInvoiceReminders({
        prisma: w.prisma as never,
        mailer: w.mailer(),
        appUrl: APP,
        secret: SECRET,
        now: new Date(iso),
      });

    it("New York: not on the evening of the due date, but just after local midnight", async () => {
      const w = invoiceMailWorld();
      w.timezones.u1 = "America/New_York";
      optIn(w);
      expect(await at(w, "2026-10-11T00:00:00Z")).toMatchObject({ sent: 0 }); // 20:00 on 10-10 in New York
      expect(await at(w, "2026-10-11T05:00:00Z")).toMatchObject({ sent: 1 }); // 01:00 on 10-11 in New York
    });

    it("Tokyo: already the next day there while UTC is still on the due date", async () => {
      const w = invoiceMailWorld();
      w.timezones.u1 = "Asia/Tokyo";
      optIn(w);
      expect(await at(w, "2026-10-10T16:00:00Z")).toMatchObject({ sent: 1 }); // 01:00 on 10-11 in Tokyo
    });

    it.each([null, "Not/AZone"])("timezone %s keeps the UTC date", async (tz) => {
      const w = invoiceMailWorld();
      w.timezones.u1 = tz;
      optIn(w);
      expect(await at(w, "2026-10-11T00:00:00Z")).toMatchObject({ sent: 1 });
    });
  });

  it("never reminds about a paid invoice, an invoice that did not opt in, or one with no due date", async () => {
    const w = invoiceMailWorld();
    optIn(w, { paid_date: "2026-10-12" });
    Object.assign(w.invoices.find((i) => i.id === "d") as Inv, { remind_overdue: true });
    expect(await run(w, "2026-10-20")).toMatchObject({ considered: 0, sent: 0 });
    optIn(w, { paid_date: null, remind_overdue: false });
    expect(await run(w, "2026-10-20")).toMatchObject({ sent: 0 });
    expect(w.sent).toHaveLength(0);
  });

  it("lets only one of two overlapping runs send a given reminder", async () => {
    const w = invoiceMailWorld();
    optIn(w);
    // both runs read the list before either claims, so only the conditional claim can stop the second
    const realFind = w.prisma.invoice.findMany.getMockImplementation() as (a: never) => Promise<Inv[]>;
    let arrived = 0;
    let release: () => void = () => undefined;
    const both = new Promise<void>((r) => {
      release = r;
    });
    w.prisma.invoice.findMany.mockImplementation((async (a: never) => {
      const rows = (await realFind(a)).map((r) => ({ ...r }));
      if (++arrived === 2) release();
      await both;
      return rows;
    }) as never);
    const [x, y] = await Promise.all([run(w, "2026-10-11"), run(w, "2026-10-11")]);
    expect(x.sent + y.sent).toBe(1);
    expect(w.sent).toHaveLength(1);
  });

  it("gives the claim back when the email service fails, so the next hour tries again", async () => {
    const w = invoiceMailWorld();
    optIn(w);
    w.flags.failing = true;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await run(w, "2026-10-11")).toMatchObject({ sent: 0, retry: 1 });
    quiet.mockRestore();
    expect(w.invoices.find((i) => i.id === "a")?.reminders_sent).toBe(0);
    w.flags.failing = false;
    expect(await run(w, "2026-10-11")).toMatchObject({ sent: 1 });
    expect(w.invoices.find((i) => i.id === "a")?.reminders_sent).toBe(1);
  });

  it("retries after a daily limit, but gives up on a client who opted out", async () => {
    const w = invoiceMailWorld();
    optIn(w);
    w.limiter.rows.set(`invmail:r:${await sha256Hex("ap@acme.com")}`, {
      key: `invmail:r:${await sha256Hex("ap@acme.com")}`,
      count: 3,
      reset_at: Math.floor(Date.now() / 1000) + 3600,
    });
    expect(await run(w, "2026-10-11")).toMatchObject({ sent: 0, retry: 1 });
    expect(w.invoices.find((i) => i.id === "a")?.reminders_sent).toBe(0);
    w.limiter.rows.clear();
    await suppressEmails(w.prisma as never, ["ap@acme.com"], "asked-to-stop");
    expect(await run(w, "2026-10-11")).toMatchObject({ sent: 0, skipped: 1, retry: 0 });
    expect(w.invoices.find((i) => i.id === "a")?.reminders_sent).toBe(1); // used up, not retried every hour
    expect(w.sent).toHaveLength(0);
  });

  it("does nothing at all when email isn't set up", async () => {
    const w = invoiceMailWorld();
    optIn(w);
    w.flags.mailerOn = false;
    expect(await run(w, "2026-10-20")).toEqual({ considered: 0, sent: 0, skipped: 0, retry: 0 });
    expect(w.invoices.find((i) => i.id === "a")?.reminders_sent).toBe(0);
  });
});

describe("the stop link", () => {
  it("is signed per address and ignores case", async () => {
    const t = await stopEmailToken(SECRET, "Ap@Acme.com");
    expect(await verifyStopEmailToken(SECRET, "ap@acme.com", t)).toBe(true);
    expect(await verifyStopEmailToken(SECRET, "someone@else.com", t)).toBe(false);
    expect(await verifyStopEmailToken(SECRET, "ap@acme.com", `${t}x`)).toBe(false);
    expect(await verifyStopEmailToken("other-secret", "ap@acme.com", t)).toBe(false);
    expect(await verifyStopEmailToken(SECRET, "", t)).toBe(false);
  });

  it("stops an address only on POST with a valid signature", async () => {
    const w = invoiceMailWorld();
    prismaMock.mockResolvedValue(w.prisma);
    const { POST, GET } = await import("@/app/api/stop-emails/route");
    const t = await stopEmailToken(SECRET, "ap@acme.com");
    const url = (e: string, tok: string) =>
      `${APP}/api/stop-emails?e=${encodeURIComponent(e)}&t=${encodeURIComponent(tok)}`;
    expect((await POST(new Request(url("ap@acme.com", "nope"), { method: "POST" }))).status).toBe(400);
    expect((await POST(new Request(url("other@acme.com", t), { method: "POST" }))).status).toBe(400); // a token for a different address
    expect(w.suppressed.size).toBe(0);
    expect(GET().status).toBe(405); // a mail scanner opening the link changes nothing
    expect(w.suppressed.size).toBe(0);
    const ok = await POST(new Request(url("ap@acme.com", t), { method: "POST" }));
    expect(ok.status).toBe(200);
    expect(w.suppressed.get("ap@acme.com")).toBe("asked-to-stop");
    // and from then on nothing is sent to it
    await expect(w.as("u1").invoiceMail.send({ invoiceId: "a" })).rejects.toThrow(/asked not to get emails/);
  });
});
