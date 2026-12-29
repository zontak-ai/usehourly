import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import ResetPasswordPage from "@/app/(main)/reset-password/page";

import { NEW_PASSWORD, startCleanWorld } from "./helpers/start-clean-world";

/**
 * What the screen behind a password-reset link shows: the Keep or Start clean question only for a live link of a
 * never-confirmed account with data, and loading the page changes nothing. The clicks are in
 * e2e/confirm-email-claim.spec.ts.
 */

const ctl = vi.hoisted(() => ({ DB: undefined as unknown }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: { DB: ctl.DB } }) }));
// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({ CredentialsSignin: class CredentialsSignin extends Error {} }));
vi.mock("@/lib/trpc", () => ({
  trpc: { account: { resetPassword: { useMutation: () => ({ mutateAsync: vi.fn(), isPending: false }) } } },
}));

const QUESTION = "This account already has data from before the email was confirmed. Keep it, or start clean?";
const NEEDS_LINK = "This page needs the link from your email.";

/** Leaves Jo with an account without data: only the expense, the day off and the shared timesheet stay. */
const NO_DATA = `DELETE FROM invoice_logos WHERE user_id = 'u1';
  DELETE FROM invoices WHERE user_id = 'u1';
  DELETE FROM time_entries WHERE user_id = 'u1';
  DELETE FROM projects WHERE user_id = 'u1';
  DELETE FROM clients WHERE user_id = 'u1';
  UPDATE auth_users SET business_name = NULL, ein = NULL, address = NULL, logo = NULL, payment_instructions = NULL,
    tax_name = NULL, tax_rate = NULL, tax_number = NULL WHERE id = 'u1';`;

async function world() {
  const w = await startCleanWorld();
  ctl.DB = w.DB;
  return w;
}

async function load(token: string | string[]) {
  const page = await ResetPasswordPage({ searchParams: Promise.resolve({ token }) });
  return renderToStaticMarkup(page).replaceAll("&#x27;", "'");
}

/** The radio that stands in the label with these words. */
const radio = (markup: string, label: string) =>
  new RegExp(`<label[^>]*>(<input[^>]*>)${label}</label>`).exec(markup)?.[1];
const button = (markup: string) => /<button([^>]*)>([^<]*)<\/button>/.exec(markup);

function expectFormWithoutQuestion(markup: string) {
  expect(markup).toContain("New password again");
  expect(markup).not.toContain(QUESTION);
  expect(markup).not.toContain('type="radio"');
  expect(button(markup)?.[1]).toContain('data-variant="primary"');
  expect(button(markup)?.[2]).toBe("Save new password");
}

describe("The screen behind a password-reset link", () => {
  it("asks a never-confirmed account with data, with Keep picked and no warning", async () => {
    const w = await world();

    const markup = await load(await w.resetToken());

    expect(markup).toContain(QUESTION);
    expect(radio(markup, "Keep my data")).toContain('checked=""');
    expect(radio(markup, "Start clean")).toContain('type="radio"');
    expect(radio(markup, "Start clean")).not.toContain('checked=""');
    expect(button(markup)?.[2]).toBe("Save new password");
    expect(markup).not.toContain("Deletes all clients");
    expect(markup).not.toContain("Delete data and save password");
  });

  it("changes nothing when it is opened twice, and the link still works", async () => {
    const w = await world();
    const token = await w.resetToken();
    const stored = () => [
      w.rows("SELECT * FROM auth_users"),
      w.rows("SELECT * FROM email_tokens"),
      w.othersRows(),
      w.counts(["clients", "projects", "time_entries", "invoices", "invoice_logos", "expenses"]),
    ];
    const before = stored();

    await load(token);
    await load(token);

    expect(stored()).toEqual(before);
    expect(w.rows("SELECT id FROM email_tokens WHERE used_at IS NULL")).toHaveLength(1);
    expect(await w.caller().account.resetPassword({ token, newPassword: NEW_PASSWORD })).toEqual({ ok: true });
    expect(await w.canSignIn(NEW_PASSWORD)).toBe(true);
  });

  it.each([
    ["a client", "INSERT INTO clients (id, user_id, name) VALUES ('c9', 'u1', 'Acme')"],
    [
      "an invoice",
      `INSERT INTO invoices (id, user_id, client_name, number, issue_date, period_from, period_to, total_minutes,
         total_cents, snapshot, search_text)
         VALUES ('inv9', 'u1', 'Acme', 'INV-9', '2026-11-01', '2026-10-03', '2026-10-03', 60, 100, '{}', '')`,
    ],
    ["a stored invoice logo", "INSERT INTO invoice_logos (id, user_id, hash, data) VALUES ('l9', 'u1', 'h9', 'x')"],
    ["a business name", "UPDATE auth_users SET business_name = 'Studio' WHERE id = 'u1'"],
    ["a tax ID", "UPDATE auth_users SET ein = '12-3456789' WHERE id = 'u1'"],
    ["an address", "UPDATE auth_users SET address = '1 Main St' WHERE id = 'u1'"],
    ["a logo", "UPDATE auth_users SET logo = 'data:image/png;base64,AA==' WHERE id = 'u1'"],
    ["payment instructions", "UPDATE auth_users SET payment_instructions = 'ACH' WHERE id = 'u1'"],
    ["a tax name", "UPDATE auth_users SET tax_name = 'VAT' WHERE id = 'u1'"],
    ["a tax rate", "UPDATE auth_users SET tax_rate = 2000 WHERE id = 'u1'"],
    ["a tax number", "UPDATE auth_users SET tax_number = 'GB1' WHERE id = 'u1'"],
  ])("asks when the only data is %s", async (_name, onlyData) => {
    const w = await world();
    w.db.exec(`${NO_DATA} ${onlyData}`);

    expect(await load(await w.resetToken())).toContain(QUESTION);
  });

  it.each(["USD", "EUR"])("does not ask an account without data (currency %s)", async (currency) => {
    const w = await world();
    w.db.exec(`${NO_DATA} UPDATE auth_users SET currency = '${currency}' WHERE id = 'u1'`);

    expectFormWithoutQuestion(await load(await w.resetToken()));
  });

  it.each([
    ["a confirmed account", "UPDATE auth_users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = 'u1'"],
    ["a used link", "UPDATE email_tokens SET used_at = 1"],
    ["an expired link", "UPDATE email_tokens SET expires_at = 1"],
  ])("does not ask for %s", async (_name, change) => {
    const w = await world();
    const token = await w.resetToken();
    w.db.exec(change);

    expectFormWithoutQuestion(await load(token));
  });

  it("does not ask for an unknown link or a confirm-email link", async () => {
    const w = await world();

    expectFormWithoutQuestion(await load("x".repeat(40)));
    expectFormWithoutQuestion(await load(await w.confirmToken()));
  });

  it("asks for the emailed link when the token is empty or repeated", async () => {
    const w = await world();
    const token = await w.resetToken();

    for (const given of ["", [token, token]]) {
      const markup = await load(given);
      expect(markup).toContain(NEEDS_LINK);
      expect(markup).not.toContain(QUESTION);
    }
  });
});
