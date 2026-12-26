import { compare } from "bcryptjs";
import { describe, expect, it } from "vitest";

import { LINK_PROBLEM } from "@/server/routers/account-shared";

import { emailWorld, resetUser, tokenIn } from "./helpers/email-world";

describe("confirming an email address", () => {
  it("register emails a link; opening it confirms the address, once", async () => {
    const w = emailWorld();
    const { id } = await w
      .caller()
      .account.register({ name: "Jo", email: "Jo@Example.com", password: "long-enough-pw" });
    expect(w.outbox).toHaveLength(1);
    expect(w.outbox[0].to).toBe("jo@example.com");
    expect(w.outbox[0].text).toContain("https://app.example.com/verify-email?token=");
    // only a hash of the token is stored
    const token = tokenIn(w.outbox[0]);
    expect([...w.tokens.values()].every((t) => t.token_hash !== token)).toBe(true);

    await w.caller().account.verifyEmail({ token, newPassword: "a-brand-new-password" });
    expect(w.users.get(id)?.email_verified_at).toBeInstanceOf(Date);

    await expect(w.caller().account.verifyEmail({ token, newPassword: "yet-another-password" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: LINK_PROBLEM,
    });
  });

  it("still creates the account when no email service is set up", async () => {
    const w = emailWorld();
    const out = await w.caller({ mailer: null }).account.register({
      name: "Jo",
      email: "jo@example.com",
      password: "long-enough-pw",
    });
    expect(out.id).toBeTruthy();
    expect(w.outbox).toHaveLength(0);
    expect(w.tokens.size).toBe(0);
  });

  it("says plainly that email is not set up when asked to send another", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await expect(w.caller({ userId: "u1", mailer: null }).account.sendVerification()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("limits how often a confirmation email can be requested", async () => {
    const w = emailWorld([await resetUser("u1")]);
    const c = w.caller({ userId: "u1" });
    for (let i = 0; i < 3; i++) await c.account.sendVerification();
    await expect(c.account.sendVerification()).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(w.outbox).toHaveLength(3);
  });
});

describe("a one-time link opened twice at the same moment", () => {
  it("changes the password for exactly one of two simultaneous reset requests", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await w.caller().account.requestPasswordReset({ email: "jo@example.com" });
    const token = tokenIn(w.outbox[0]);
    const results = await Promise.allSettled([
      w.caller().account.resetPassword({ token, newPassword: "first-new-password" }),
      w.caller().account.resetPassword({ token, newPassword: "second-new-password" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    // one claim happened, not two: it signs out once when it starts and once when it ends
    expect(w.users.get("u1")?.token_version).toBe(2);
  });

  it("confirms the address once for two simultaneous confirmations", async () => {
    const w = emailWorld();
    const { id } = await w
      .caller()
      .account.register({ name: "Jo", email: "jo@example.com", password: "long-enough-pw" });
    const token = tokenIn(w.outbox[0]);
    const results = await Promise.allSettled([
      w.caller().account.verifyEmail({ token, newPassword: "first-new-password" }),
      w.caller().account.verifyEmail({ token, newPassword: "second-new-password" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(w.users.get(id)?.email_verified_at).toBeInstanceOf(Date);
    expect(w.users.get(id)?.token_version).toBe(2);
  });

  it("an expired link is refused by the claim itself and nothing is marked used", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await w.caller().account.requestPasswordReset({ email: "jo@example.com" });
    const token = tokenIn(w.outbox[0]);
    for (const [id, t] of w.tokens) w.tokens.set(id, { ...t, expires_at: 1 });
    await expect(
      w.caller().account.resetPassword({ token, newPassword: "a-brand-new-password" }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect([...w.tokens.values()].every((t) => t.used_at === null)).toBe(true);
  });
});

describe("resetting a forgotten password", () => {
  it("emails a link, accepts a new password once, signs every device out and confirms the address", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await w.caller().account.requestPasswordReset({ email: "JO@example.com" });
    expect(w.outbox).toHaveLength(1);
    const token = tokenIn(w.outbox[0]);

    await w.caller().account.resetPassword({ token, newPassword: "a-brand-new-password" });
    const after = w.users.get("u1");
    expect(await compare("a-brand-new-password", after?.password_hash ?? "")).toBe(true);
    expect(await compare("old-password", after?.password_hash ?? "")).toBe(false);
    expect(after?.token_version).toBe(2); // every older session is dead
    expect(after?.email_verified_at).toBeInstanceOf(Date);

    await expect(
      w.caller().account.resetPassword({ token, newPassword: "yet-another-password" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await compare("a-brand-new-password", w.users.get("u1")?.password_hash ?? "")).toBe(true);
  });

  it("answers the same for an unknown address and sends nothing", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await expect(w.caller().account.requestPasswordReset({ email: "nobody@example.com" })).resolves.toEqual({
      ok: true,
    });
    expect(w.outbox).toHaveLength(0);
  });

  it("a newer link replaces the older one", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await w.caller().account.requestPasswordReset({ email: "jo@example.com" });
    await w.caller().account.requestPasswordReset({ email: "jo@example.com" });
    const [first, second] = w.outbox.map(tokenIn);
    await expect(
      w.caller().account.resetPassword({ token: first, newPassword: "a-brand-new-password" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      w.caller().account.resetPassword({ token: second, newPassword: "a-brand-new-password" }),
    ).resolves.toEqual({ ok: true });
  });

  it("refuses an expired link and changes nothing", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await w.caller().account.requestPasswordReset({ email: "jo@example.com" });
    const token = tokenIn(w.outbox[0]);
    for (const [id, t] of w.tokens) w.tokens.set(id, { ...t, expires_at: 1 });
    await expect(
      w.caller().account.resetPassword({ token, newPassword: "a-brand-new-password" }),
    ).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(w.users.get("u1")?.token_version).toBe(0);
  });

  it("refuses a verification link used as a reset link", async () => {
    const w = emailWorld();
    await w.caller().account.register({ name: "Jo", email: "jo@example.com", password: "long-enough-pw" });
    const verifyToken = tokenIn(w.outbox[0]);
    await expect(
      w.caller().account.resetPassword({ token: verifyToken, newPassword: "a-brand-new-password" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("explains when email is not set up, and throttles repeated requests", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await expect(
      w.caller({ mailer: null }).account.requestPasswordReset({ email: "jo@example.com" }),
    ).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    const c = w.caller({ ip: "203.0.113.5" });
    for (let i = 0; i < 3; i++) await c.account.requestPasswordReset({ email: "jo@example.com" });
    // The fourth from the same connection for the same address is refused...
    await expect(c.account.requestPasswordReset({ email: "jo@example.com" })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    expect(w.outbox).toHaveLength(3);
    // ...but that does not lock the real owner out: asking from another connection still works.
    await w.caller({ ip: "198.51.100.7" }).account.requestPasswordReset({ email: "jo@example.com" });
    expect(w.outbox).toHaveLength(4);
  });

  it("stops one connection from sweeping many addresses, and caps mail to one address overall", async () => {
    const w = emailWorld([await resetUser("u1")]);
    const noisy = w.caller({ ip: "203.0.113.9" });
    for (let i = 0; i < 5; i++) await noisy.account.requestPasswordReset({ email: `x${i}@example.com` });
    await expect(noisy.account.requestPasswordReset({ email: "x6@example.com" })).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    // 20 requests for one address from 20 different places is the ceiling that stops mail-bombing.
    for (let i = 0; i < 20; i++) {
      await w.caller({ ip: `192.0.2.${i + 1}` }).account.requestPasswordReset({ email: "jo@example.com" });
    }
    await expect(
      w.caller({ ip: "192.0.2.200" }).account.requestPasswordReset({ email: "jo@example.com" }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("rejects a short new password before touching anything", async () => {
    const w = emailWorld([await resetUser("u1")]);
    await w.caller().account.requestPasswordReset({ email: "jo@example.com" });
    const token = tokenIn(w.outbox[0]);
    await expect(w.caller().account.resetPassword({ token, newPassword: "short" })).rejects.toThrow();
    expect(w.prisma.authUser.update).not.toHaveBeenCalled();
  });
});
