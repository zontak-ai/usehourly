import { describe, expect, it, vi } from "vitest";

import { DELETED_TABLES, NEW_PASSWORD, OLD_PASSWORD, startCleanWorld } from "./helpers/start-clean-world";

/**
 * Jo (u1) registers, logs time and bills it, but never confirms the address. A password reset with Start clean deletes
 * Jo's clients, projects, entries, invoices and invoice settings, all or nothing, and only while the address is still
 * unconfirmed. Without that choice the reset deletes nothing. Al (u2) is another account.
 */

const ctl = vi.hoisted(() => ({ DB: undefined as unknown }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: { DB: ctl.DB } }) }));
// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({ CredentialsSignin: class CredentialsSignin extends Error {} }));

const LINK_PASSWORD = "the-confirm-link-password";
const REFUSED = "This account is already confirmed, so nothing was deleted. Your new password is saved.";

const KEPT_TABLES = ["expenses", "non_billable_days", "timesheet_shares"];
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

async function world() {
  const w = await startCleanWorld();
  ctl.DB = w.DB;
  return w;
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

  it("deletes client credits and team members' hours too, and keeps expenses without their client", async () => {
    const w = await world();
    w.db.exec(
      `INSERT INTO client_credits (id, user_id, client_id, amount_cents, reason) VALUES ('cr1', 'u1', 'c1', 100, 'r');
       INSERT INTO time_entries (id, user_id, project_id, date, minutes, author_id, updated_at)
         VALUES ('e4', 'u1', 'p1', '2026-10-05', 30, 'u2', '2026-10-05T10:00:00.000Z');`,
    );

    await w.reset({ startClean: true });

    expect(w.rows("SELECT id FROM client_credits WHERE user_id = 'u1'")).toEqual([]);
    expect(w.rows("SELECT id FROM time_entries WHERE id = 'e4'")).toEqual([]);
    expect(w.rows("SELECT id, client_id FROM expenses").map((expense) => ({ ...expense }))).toEqual([
      { id: "x1", client_id: null },
    ]);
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
