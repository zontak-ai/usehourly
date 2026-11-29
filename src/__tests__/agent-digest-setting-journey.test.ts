import { afterEach, describe, expect, it, vi } from "vitest";

import { GET as offGet, POST as offPost } from "@/app/api/agent-digest/off/route";
import { getPrisma } from "@/lib/prisma";
import { agentDigestOffToken, unsubscribeToken } from "@/lib/reminder-token";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

vi.mock("@/lib/prisma", () => ({ getPrisma: vi.fn() }));
vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentAutoLog"]),
);

const SECRET = "test-secret";
const createCaller = createCallerFactory(appRouter);

describe("the evening email setting in Account", () => {
  const asUser = (db: object, mailer: object | null = { send: vi.fn() }) =>
    createCaller({ session: { user: { id: "u1" }, expires: "" }, prisma: db as never, mailer: mailer as never });
  const accountDb = (over: Record<string, unknown> = {}) => {
    const row = { is_demo: false, email_verified_at: new Date("2026-01-01"), timezone: null, ...over };
    return {
      authUser: { findUnique: vi.fn(async () => row), update: vi.fn(async () => ({})) },
      invoice: { count: vi.fn(async () => 0) },
    };
  };

  it("is for signed-in accounts only", async () => {
    const out = createCaller({ session: null, prisma: accountDb() as never });
    await expect(out.account.setAgentDigest({ enabled: false })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("refuses a demo account turning it on, and saves nothing", async () => {
    const db = accountDb({ is_demo: true });
    await expect(asUser(db).account.setAgentDigest({ enabled: true, timezone: "UTC" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(db.authUser.update).not.toHaveBeenCalled();
  });

  it("throws on a 65-character time zone and saves nothing", async () => {
    const db = accountDb();
    await expect(asUser(db).account.setAgentDigest({ enabled: true, timezone: "x".repeat(65) })).rejects.toThrow();
    expect(db.authUser.update).not.toHaveBeenCalled();
  });

  it("can always be turned off, even with no email service and an unconfirmed address", async () => {
    const db = accountDb({ email_verified_at: null });
    await expect(asUser(db, null).account.setAgentDigest({ enabled: false })).resolves.toEqual({ enabled: false });
    expect(db.authUser.update).toHaveBeenCalledWith({ where: { id: "u1" }, data: { agent_digest: false } });
  });

  it("turns on with the time zone saved, for a confirmed account", async () => {
    const db = accountDb();
    await expect(asUser(db).account.setAgentDigest({ enabled: true, timezone: "Europe/Berlin" })).resolves.toEqual({
      enabled: true,
    });
    expect(db.authUser.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { agent_digest: true, timezone: "Europe/Berlin" },
    });
  });

  it("keeps the saved time zone when none is sent", async () => {
    const db = accountDb({ timezone: "Asia/Tokyo" });
    await asUser(db).account.setAgentDigest({ enabled: true });
    expect(db.authUser.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { agent_digest: true, timezone: "Asia/Tokyo" },
    });
  });

  it("needs the email service and a confirmed address to turn on", async () => {
    const noMailer = accountDb();
    await expect(
      asUser(noMailer, null).account.setAgentDigest({ enabled: true, timezone: "UTC" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    const unconfirmed = accountDb({ email_verified_at: null });
    await expect(asUser(unconfirmed).account.setAgentDigest({ enabled: true, timezone: "UTC" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("confirm your email"),
    });
    expect(noMailer.authUser.update).not.toHaveBeenCalled();
    expect(unconfirmed.authUser.update).not.toHaveBeenCalled();
  });

  it("refuses an unknown time zone, or none known, and saves nothing", async () => {
    const db = accountDb();
    await expect(asUser(db).account.setAgentDigest({ enabled: true, timezone: "Mars/Base" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(asUser(db).account.setAgentDigest({ enabled: true })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.authUser.update).not.toHaveBeenCalled();
  });

  it("account.me returns agent_digest and timezone", async () => {
    const row = { id: "u1", email: "a@example.com", agent_digest: true, timezone: "Europe/Berlin", password_hash: "x" };
    const db = {
      authUser: { findUnique: vi.fn(async () => row) },
      invoice: { count: vi.fn(async () => 0) },
    };
    const me = await asUser(db).account.me();
    expect(me).toMatchObject({ agent_digest: true, timezone: "Europe/Berlin" });
    const select = (db.authUser.findUnique.mock.calls[0] as unknown as [{ select: Record<string, boolean> }])[0].select;
    expect(select).toMatchObject({ agent_digest: true, timezone: true });
  });

  it("answers not found while the agentAutoLog switch is off", async () => {
    vi.resetModules();
    vi.doUnmock("@/lib/features");
    const { appRouter: realRouter } = await import("@/server/routers/_app");
    const { createCallerFactory: realFactory } = await import("@/server/trpc");
    const db = accountDb();
    const caller = realFactory(realRouter)({
      session: { user: { id: "u1" }, expires: "" },
      prisma: db as never,
      mailer: { send: vi.fn() } as never,
    });
    await expect(caller.account.setAgentDigest({ enabled: false })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(db.authUser.update).not.toHaveBeenCalled();
  });
});

describe("the one-click turn-off link of the evening email", () => {
  type U = { id: string; agent_digest: boolean; weekly_reminder: boolean };
  const users: U[] = [];
  const fakeDb = () => ({
    authUser: {
      updateMany: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<U> }) => {
        const u = users.find((x) => x.id === where.id);
        if (!u) return { count: 0 };
        Object.assign(u, data);
        return { count: 1 };
      }),
    },
  });
  const setup = () => {
    users.splice(0, users.length, { id: "ada", agent_digest: true, weekly_reminder: true });
    const db = fakeDb();
    vi.mocked(getPrisma).mockResolvedValue(db as never);
    vi.stubEnv("AUTH_SECRET", SECRET);
    return db;
  };
  const off = (token: string, init: RequestInit = { method: "POST" }) =>
    offPost(new Request(`https://usehourly.app/api/agent-digest/off?u=ada&t=${encodeURIComponent(token)}`, init));
  afterEach(() => vi.unstubAllEnvs());

  it("turns only the evening email off and answers ok", async () => {
    setup();
    const res = await off(await agentDigestOffToken(SECRET, "ada"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(users[0]).toMatchObject({ agent_digest: false, weekly_reminder: true });
  });

  it("refuses a wrong token and a Friday reminder token, changing nothing", async () => {
    const db = setup();
    for (const token of ["wrong", await unsubscribeToken(SECRET, "ada")]) {
      const res = await off(token);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "This link isn't valid." });
    }
    expect(db.authUser.updateMany).not.toHaveBeenCalled();
    expect(users[0].agent_digest).toBe(true);
  });

  it("redirects to the confirmation page after the page's button", async () => {
    setup();
    const form = new FormData();
    form.set("page", "1");
    const res = await off(await agentDigestOffToken(SECRET, "ada"), { method: "POST", body: form });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://usehourly.app/agent-digest/off?done=1");
    expect(users[0].agent_digest).toBe(false);
  });

  it("does nothing on GET, so link scanners cannot unsubscribe anyone", async () => {
    const res = offGet();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });
});
