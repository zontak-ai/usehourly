import { describe, expect, it, vi } from "vitest";

import { hashToken } from "@/lib/email-token";
import { resolveSocialUser } from "@/server/social-signin";

import { sqliteWorld } from "./billed-world";

/**
 * Someone registers with Jo's address and never confirms it, then makes clients, invoices, tokens and team invites.
 * When Jo claims the account (Google sign-in or a password reset) it starts clean and the stranger keeps no way in.
 * A confirmed account is never wiped.
 */

type World = ReturnType<typeof sqliteWorld>;
const FUTURE = Math.floor(Date.now() / 1000) + 3600;
const CONFIRMED = "2026-10-01T10:00:00.000Z";

/** What the stranger left on u1 besides the billed day, plus one client of another account. */
function seedStrangerData({ db }: World) {
  db.exec(
    `INSERT INTO invoice_links (id, user_id, invoice_id, token_hash, token_prefix, expires_at)
       VALUES ('l1', 'u1', 'inv1', 'link-hash', 'lnk', ${FUTURE});
     INSERT INTO invoice_logos (id, user_id, hash, data) VALUES ('lg1', 'u1', 'h1', 'data:image/png;base64,AA');
     UPDATE auth_users SET business_name = 'Stranger LLC', tax_number = 'T-1', invoice_branding = 0 WHERE id = 'u1';
     INSERT INTO api_tokens (id, user_id, name, token_hash, prefix) VALUES ('t1', 'u1', 'mcp', 'tok-hash', 'hrl_');
     INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ('oc1', 'Robot', '[]');
     INSERT INTO oauth_codes (id, code_hash, client_id, user_id, redirect_uri, code_challenge, access, expires_at)
       VALUES ('code1', 'code-hash', 'oc1', 'u1', 'https://x.invalid/cb', 'ch', 'write', ${FUTURE});
     INSERT INTO team_members (id, owner_id, email, label, token_hash, expires_at)
       VALUES ('tm1', 'u1', 'pal@x.invalid', 'Pal', 'invite-hash', ${FUTURE});
     INSERT INTO team_members (id, owner_id, member_id, email, label, accepted_at)
       VALUES ('tm2', 'u1', 'u2', 'al@x.invalid', 'Al', 1);
     INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u2', 'Other');`,
  );
}

const googleClaim = ({ prisma }: World) =>
  resolveSocialUser(prisma, {
    provider: "google",
    providerId: "g-1",
    emails: [{ email: "jo@x.invalid", primary: true, verified: true }],
  });

/** Leaves a live reset link for u1 in the table and uses it, as the emailed link would. */
async function resetClaim({ db, callerFor }: World, token = "reset-link-token-0123456789") {
  db.exec(
    `INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at)
       VALUES ('${token}', 'u1', 'reset', '${await hashToken(token)}', ${FUTURE});`,
  );
  return callerFor("u1").account.resetPassword({ token, newPassword: "jo-own-password" });
}

const owner = ({ prisma }: World) => prisma.authUser.findUniqueOrThrow({ where: { id: "u1" } });

async function countsFor({ prisma }: World) {
  const mine = { where: { user_id: "u1" } };
  return {
    clients: await prisma.client.count(mine),
    projects: await prisma.project.count(mine),
    entries: await prisma.timeEntry.count(mine),
    invoices: await prisma.invoice.count(mine),
    links: await prisma.invoiceLink.count(mine),
    logos: await prisma.invoiceLogo.count(mine),
    codes: await prisma.oauthCode.count(mine),
  };
}

const EMPTY = { clients: 0, projects: 0, entries: 0, invoices: 0, links: 0, logos: 0, codes: 0 };
/** One of each, as `seedStrangerData` leaves them. */
const SEEDED = { clients: 1, projects: 1, entries: 1, invoices: 1, links: 1, logos: 1, codes: 1 };

async function expectStartedClean(w: World) {
  expect(await countsFor(w)).toEqual(EMPTY);
  const u = await owner(w);
  expect([u.business_name, u.tax_number, u.invoice_branding]).toEqual([null, null, true]);
  expect(u.email_verified_at).not.toBeNull();
  const tokens = await w.prisma.apiToken.findMany({ where: { user_id: "u1" } });
  expect(tokens.map((t) => t.revoked_at !== null)).toEqual([true]);
  const team = await w.prisma.teamMember.findMany({ where: { owner_id: "u1" }, orderBy: { id: "asc" } });
  expect(team.map((t) => [t.id, t.revoked_at !== null, t.token_hash])).toEqual([
    ["tm1", true, null],
    ["tm2", true, null],
  ]);
  expect(await w.prisma.client.findUnique({ where: { id: "c2" } })).toMatchObject({ user_id: "u2" });
}

async function expectAllKept(w: World) {
  expect(await countsFor(w)).toEqual(SEEDED);
  expect(await w.prisma.timeEntry.findUnique({ where: { id: "e2" } })).toMatchObject({ invoice_id: "inv1" });
  expect((await owner(w)).business_name).toBe("Stranger LLC");
  expect((await w.prisma.apiToken.findMany()).map((t) => t.revoked_at)).toEqual([null]);
  expect((await w.prisma.teamMember.findMany()).map((t) => t.revoked_at)).toEqual([null, null]);
}

function world() {
  const w = sqliteWorld();
  seedStrangerData(w);
  return w;
}

describe("claiming a never-confirmed account", () => {
  it("through Google: the account comes back empty, with every old way in cut", async () => {
    const w = world();
    const before = await owner(w);
    expect(await countsFor(w)).toEqual(SEEDED);
    expect(await googleClaim(w)).toMatchObject({ ok: true, created: false });
    await expectStartedClean(w);
    const after = await owner(w);
    expect([after.google_id, after.token_version]).toEqual(["g-1", before.token_version + 1]);
  });

  it("through a password reset: the account comes back empty, with every old way in cut", async () => {
    const w = world();
    await expect(resetClaim(w)).resolves.toEqual({ ok: true });
    await expectStartedClean(w);
    expect((await owner(w)).password_hash).not.toBe("x");
  });
});

describe("claiming a confirmed account", () => {
  const confirmed = () => {
    const w = world();
    w.db.exec(`UPDATE auth_users SET email_verified_at = '${CONFIRMED}' WHERE id = 'u1';`);
    return w;
  };

  it("through Google keeps all data and access, but still clears the password and signs out", async () => {
    const w = confirmed();
    const before = await owner(w);
    expect(await googleClaim(w)).toMatchObject({ ok: true, created: false });
    await expectAllKept(w);
    const after = await owner(w);
    expect(after.password_hash).not.toBe("x");
    expect(after.token_version).toBe(before.token_version + 1);
  });

  it("through a password reset keeps all data and access", async () => {
    const w = confirmed();
    await expect(resetClaim(w)).resolves.toEqual({ ok: true });
    await expectAllKept(w);
  });
});

describe("a claim that fails part-way", () => {
  const failOnce = (w: World) => vi.spyOn(w.prisma.invoice, "deleteMany").mockRejectedValueOnce(new Error("d1 down"));

  it("leaves the account unconfirmed with its password, and a second Google claim finishes the job", async () => {
    const w = world();
    const spy = failOnce(w);
    await expect(googleClaim(w)).rejects.toThrow("d1 down");
    expect(await owner(w)).toMatchObject({ email_verified_at: null, password_hash: "x", google_id: null });
    spy.mockRestore();
    expect(await googleClaim(w)).toMatchObject({ ok: true, created: false });
    await expectStartedClean(w);
  });

  it("leaves the account unconfirmed with its password, and a new reset link finishes the job", async () => {
    const w = world();
    const spy = failOnce(w);
    await expect(resetClaim(w)).rejects.toThrow("d1 down");
    expect(await owner(w)).toMatchObject({ email_verified_at: null, password_hash: "x" });
    spy.mockRestore();
    await expect(resetClaim(w, "second-reset-link-0123456789")).resolves.toEqual({ ok: true });
    await expectStartedClean(w);
  });
});
