import { hash } from "bcryptjs";
import { describe, expect, it, vi } from "vitest";

import type { Mailer, MailMessage } from "@/lib/mailer";
import { passwordSignIn } from "@/server/password-signin";
import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { sqliteWorld } from "./billed-world";
import { tokenIn } from "./helpers/email-world";

/**
 * Jo (u1) registers, logs time and bills it, but never confirms the address. A password reset with Start clean deletes
 * Jo's clients, projects, entries, invoices and invoice settings, all or nothing, and only while the address is still
 * unconfirmed. Without that choice the reset deletes nothing. Al (u2) is another account.
 */

const ctl = vi.hoisted(() => ({ DB: undefined as unknown }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: { DB: ctl.DB } }) }));
// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({ CredentialsSignin: class CredentialsSignin extends Error {} }));

const EMAIL = "jo@x.invalid";
const OLD_PASSWORD = "old-password";
const NEW_PASSWORD = "a-brand-new-password";
const LINK_PASSWORD = "the-confirm-link-password";
const REFUSED = "This account is already confirmed, so nothing was deleted. Your new password is saved.";

/** The five kinds of data: the four tables with rows of their own, and the stored pictures of the invoices. */
const DELETED_TABLES = ["clients", "projects", "time_entries", "invoices", "invoice_logos"];
const KEPT_TABLES = ["expenses", "non_billable_days", "timesheet_shares"];
const SETTINGS =
  "business_name, ein, address, logo, payment_instructions, tax_name, tax_rate, tax_number, currency FROM auth_users";
const NO_SETTINGS = {
  business_name: null,
  ein: null,
  address: null,
  logo: null,
  payment_instructions: null,
  tax_name: null,
  tax_rate: null,
  tax_number: null,
  currency: "USD",
};

const BUSINESS_DETAILS = `business_name = 'Studio', ein = '12-3456789', address = '1 Main St',
  logo = 'data:image/png;base64,AA==', payment_instructions = 'ACH', tax_name = 'VAT', tax_rate = 2000,
  tax_number = 'GB1', currency = 'EUR'`;

async function world() {
  const w = sqliteWorld();
  ctl.DB = w.DB;
  // vitest can hand a same-tick dynamic import of a mocked module the real one, so import the mock first
  await import("@opennextjs/cloudflare");
  w.db.prepare("UPDATE auth_users SET password_hash = ? WHERE id = 'u1'").run(await hash(OLD_PASSWORD, 4));
  w.db.exec(
    `UPDATE auth_users SET ${BUSINESS_DETAILS};
     INSERT INTO invoice_logos (id, user_id, hash, data) VALUES ('l1', 'u1', 'h1', 'data:image/png;base64,AA==');
     INSERT INTO expenses (id, user_id, client_id, date, category, amount_cents) VALUES ('x1', 'u1', 'c1', '2026-10-03', 'other', 500);
     INSERT INTO non_billable_days (user_id, date) VALUES ('u1', '2026-10-04');
     INSERT INTO timesheet_shares (id, user_id, token_hash, token_prefix, title, period_from, period_to, snapshot, expires_at)
       VALUES ('s1', 'u1', 'share-hash', 'ts_', 'October', '2026-10-01', '2026-10-31', '{}', 4000000000);
     INSERT INTO clients (id, user_id, name) VALUES ('c2', 'u2', 'Globex');
     INSERT INTO projects (id, user_id, client_id, name) VALUES ('p2', 'u2', 'c2', 'App');
     INSERT INTO invoices (id, user_id, client_id, client_name, number, issue_date, period_from, period_to,
       total_minutes, total_cents, snapshot, search_text)
       VALUES ('inv2', 'u2', 'c2', 'Globex', 'INV-1', '2026-11-01', '2026-10-03', '2026-10-03', 60, 100, '{}', '');
     INSERT INTO invoice_logos (id, user_id, hash, data) VALUES ('l2', 'u2', 'h2', 'data:image/png;base64,AA==');
     INSERT INTO time_entries (id, user_id, project_id, date, minutes, invoice_id, author_id, updated_at)
       VALUES ('e3', 'u2', 'p2', '2026-10-03', 60, 'inv2', 'u1', '2026-10-03T10:00:00.000Z');
     INSERT INTO api_tokens (id, user_id, name, token_hash, prefix) VALUES ('t1', 'u1', 'Claude', 'token-hash', 'hrly_');
     INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ('app', 'App', '[]');
     INSERT INTO oauth_codes (id, code_hash, client_id, user_id, redirect_uri, code_challenge, access, expires_at)
       VALUES ('o1', 'code-hash', 'app', 'u1', 'https://app.invalid', 'challenge', 'read', 4000000000);`,
  );

  const outbox: MailMessage[] = [];
  const mailer: Mailer = { send: async (message) => void outbox.push(message) };
  const caller = (userId?: string) =>
    createCallerFactory(appRouter)({
      session: userId ? { user: { id: userId }, expires: "" } : null,
      prisma: w.prisma,
      mailer,
      baseUrl: "https://app.example.com",
      ip: null,
    });
  const lastToken = () => tokenIn(outbox[outbox.length - 1]);
  const resetToken = async () => {
    await caller().account.requestPasswordReset({ email: EMAIL });
    return lastToken();
  };
  const reset = async (choice: { startClean?: boolean } = {}) =>
    caller().account.resetPassword({ token: await resetToken(), newPassword: NEW_PASSWORD, ...choice });
  const confirmToken = async () => {
    await caller("u1").account.sendVerification();
    return lastToken();
  };

  const rows = (sql: string) => w.db.prepare(sql).all();
  const counts = (tables: string[]) =>
    tables.map((table) => rows(`SELECT * FROM ${table} WHERE user_id = 'u1'`).length);
  const settings = (userId = "u1") => ({ ...w.db.prepare(`SELECT ${SETTINGS} WHERE id = ?`).get(userId) });
  const account = () => w.db.prepare("SELECT token_version, email_verified_at FROM auth_users WHERE id = 'u1'").get();
  const isConfirmed = () => account()?.email_verified_at !== null;
  const canSignIn = async (password: string) =>
    (await passwordSignIn(w.prisma, { email: EMAIL, password }, new Headers())) !== null;
  /** Every row that is not Jo's to delete. */
  const othersRows = () => [
    ...DELETED_TABLES.map((table) => rows(`SELECT * FROM ${table} WHERE user_id = 'u2'`)),
    rows("SELECT * FROM auth_users WHERE id = 'u2'"),
  ];
  const expectDataKept = () => {
    expect(counts(DELETED_TABLES)).toEqual([1, 1, 1, 1, 1]);
    expect(settings()).toMatchObject({ business_name: "Studio", tax_rate: 2000, currency: "EUR" });
  };

  return {
    ...w,
    caller,
    reset,
    resetToken,
    confirmToken,
    rows,
    counts,
    settings,
    account,
    isConfirmed,
    canSignIn,
    othersRows,
    expectDataKept,
  };
}

describe("Start clean on a password reset", () => {
  it("deletes the five kinds of data of a never-confirmed account, and nothing of anyone else", async () => {
    const w = await world();
    const others = w.othersRows();
    expect(others.map((table) => table.length)).toEqual([1, 1, 1, 1, 1, 1]);

    expect(await w.reset({ startClean: true })).toEqual({ ok: true, dataDeleted: true });

    expect(w.counts(DELETED_TABLES)).toEqual([0, 0, 0, 0, 0]);
    expect(w.settings()).toEqual(NO_SETTINGS);
    expect(w.othersRows()).toEqual(others);
    expect(w.counts(KEPT_TABLES)).toEqual([1, 1, 1]);
    expect(w.isConfirmed()).toBe(true);
    expect(await w.canSignIn(NEW_PASSWORD)).toBe(true);
  });

  it("deletes nothing when the confirm link lands before the delete, and says so", async () => {
    const w = await world();
    const confirm = await w.confirmToken();
    const send = w.DB.batch;
    const batch = vi.spyOn(w.DB, "batch").mockImplementationOnce(async (statements) => {
      await w.caller().account.verifyEmail({ token: confirm, newPassword: LINK_PASSWORD });
      expect(w.isConfirmed()).toBe(true);
      return send(statements);
    });

    expect(await w.reset({ startClean: true })).toEqual({ ok: true, dataDeleted: false, message: REFUSED });

    expect(batch).toHaveBeenCalledTimes(1);
    w.expectDataKept();
    expect(await w.canSignIn(NEW_PASSWORD)).toBe(true);
  });

  it("deletes nothing on an account that was confirmed before the reset link is used", async () => {
    const w = await world();
    const token = await w.resetToken();
    await w.caller("u1").account.verifyEmail({ token: await w.confirmToken() });

    const answer = await w.caller().account.resetPassword({ token, newPassword: NEW_PASSWORD, startClean: true });

    expect(answer).toEqual({ ok: true, dataDeleted: false, message: REFUSED });
    w.expectDataKept();
    expect(await w.canSignIn(NEW_PASSWORD)).toBe(true);
  });

  it.each([{}, { startClean: false }])("keeps all data when the reset says %o", async (choice) => {
    const w = await world();
    const batch = vi.spyOn(w.DB, "batch");

    expect(await w.reset(choice)).toEqual({ ok: true });

    expect(batch).not.toHaveBeenCalled();
    w.expectDataKept();
  });

  it("deletes all or nothing, and a later reset finishes what failed", async () => {
    const w = await world();
    w.db.exec("CREATE TRIGGER stop_delete BEFORE DELETE ON clients BEGIN SELECT RAISE(ABORT, 'no delete'); END");

    await expect(w.reset({ startClean: true })).rejects.toThrow("no delete");

    w.expectDataKept();
    expect(w.isConfirmed()).toBe(false);
    expect(await w.canSignIn(OLD_PASSWORD)).toBe(false);

    w.db.exec("DROP TRIGGER stop_delete");
    expect(await w.reset({ startClean: true })).toEqual({ ok: true, dataDeleted: true });
    expect(w.counts(DELETED_TABLES)).toEqual([0, 0, 0, 0, 0]);
    expect(w.isConfirmed()).toBe(true);
  });

  it.each([false, true])("cuts off old access (startClean: %s)", async (startClean) => {
    const w = await world();

    await w.reset({ startClean });

    expect(w.rows("SELECT id FROM api_tokens WHERE revoked_at IS NULL")).toEqual([]);
    expect(w.rows("SELECT id FROM oauth_codes")).toEqual([]);
    expect(w.rows("SELECT id FROM timesheet_shares WHERE revoked_at IS NULL")).toEqual([]);
    expect(w.account()?.token_version).toBe(2);
    expect(await w.canSignIn(OLD_PASSWORD)).toBe(false);
  });
});
