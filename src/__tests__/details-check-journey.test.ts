import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { BusinessDetailsCard } from "@/app/(main)/dashboard/account/_components/business-details-card";
import { DetailsCheckNotice } from "@/components/details-check-notice";
import type { SocialProvider } from "@/lib/social-login";
import { resolveSocialUser } from "@/server/social-signin";

import { NEW_PASSWORD, startCleanWorld } from "./helpers/start-clean-world";

/**
 * Jo (u1) registers but never confirms the address. Whoever claims the account and keeps its data is asked once to check
 * the name, business details and payment instructions that print on invoices (issue 1302). Al (u2) is another account.
 * The clicks are in e2e/confirm-email-claim.spec.ts and e2e/account-split.spec.ts.
 */

const ctl = vi.hoisted(() => ({ DB: undefined as unknown }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => ({ env: { DB: ctl.DB } }) }));
// next-auth does not load under vitest (it imports "next/server" without an extension).
vi.mock("next-auth", () => ({ CredentialsSignin: class CredentialsSignin extends Error {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/trpc", () => {
  const useMutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, isSuccess: false });
  return {
    trpc: {
      useUtils: () => ({}),
      account: { closeDetailsCheck: { useMutation }, updateBusiness: { useMutation } },
    },
  };
});

const QUESTION = "Check that the name, business details and payment instructions are yours";
const EMPTY_SETTINGS = `UPDATE auth_users SET business_name = NULL, ein = NULL, address = NULL, logo = NULL,
  payment_instructions = NULL, tax_name = NULL, tax_rate = NULL, tax_number = NULL WHERE id = 'u1'`;
const CONFIRMED_BEFORE = "UPDATE auth_users SET email_verified_at = CURRENT_TIMESTAMP WHERE id = 'u1'";

async function world() {
  const w = await startCleanWorld();
  ctl.DB = w.DB;
  const isDue = (userId = "u1") =>
    Boolean(w.db.prepare("SELECT details_check_due FROM auth_users WHERE id = ?").get(userId)?.details_check_due);
  /** What the dashboard shows for the stored value. */
  const notice = () => renderToStaticMarkup(createElement(DetailsCheckNotice, { isDue: isDue() }));
  const signInBy = async (provider: SocialProvider) => {
    const result = await resolveSocialUser(w.prisma, {
      provider,
      providerId: `${provider}-1`,
      emails: [{ email: "jo@x.invalid", primary: true, verified: true }],
    });
    expect(result).toMatchObject({ ok: true, user: { id: "u1" }, created: false });
  };
  const stored = () => ({ ...w.db.prepare("SELECT * FROM auth_users WHERE id = 'u1'").get() });
  return { ...w, isDue, notice, signInBy, stored };
}

describe("The question about the invoice details after a claim", () => {
  it("is asked after a password reset that keeps the data", async () => {
    const w = await world();
    expect(w.notice()).toBe("");

    await w.reset();

    expect(w.isDue()).toBe(true);
    expect(w.notice()).toContain("You had not confirmed your email before. Please check these details.");
    expect(w.notice()).not.toContain("This account was in use before");
    expect(w.notice()).toContain(QUESTION);
    expect(w.notice()).toContain('href="/dashboard/account#invoices"');
    expect(w.notice()).toContain("Dismiss");
  });

  it.each(["google", "github"] as const)("is asked after a claim by a %s sign-in", async (provider) => {
    const w = await world();

    await w.signInBy(provider);

    expect(w.isDue()).toBe(true);
    expect(w.notice()).toContain(QUESTION);
  });

  it("is asked after the confirm link with a new password, not after confirming while signed in", async () => {
    const claimed = await world();
    await claimed.caller().account.verifyEmail({ token: await claimed.confirmToken(), newPassword: NEW_PASSWORD });
    expect(claimed.isDue()).toBe(true);

    const own = await world();
    await own.caller("u1").account.verifyEmail({ token: await own.confirmToken() });
    expect(own.isConfirmed()).toBe(true);
    expect(own.isDue()).toBe(false);
  });

  it("is gone after it is closed, and no later claim of the confirmed account brings it back", async () => {
    const w = await world();
    await w.reset();

    await w.caller("u2").account.closeDetailsCheck();
    expect(w.isDue()).toBe(true);

    expect(await w.caller("u1").account.closeDetailsCheck()).toEqual({ ok: true });
    expect(w.isDue()).toBe(false);
    expect(w.notice()).toBe("");

    await w.reset();
    await w.signInBy("google");
    expect(w.isDue()).toBe(false);
  });

  it("is not asked of an account that was confirmed before, after a reset or a take-over", async () => {
    const reset = await world();
    reset.db.exec(CONFIRMED_BEFORE);
    await reset.reset();
    expect(reset.isDue()).toBe(false);

    const takenOver = await world();
    takenOver.db.exec(CONFIRMED_BEFORE);
    await takenOver.signInBy("google");
    expect(takenOver.isDue()).toBe(false);
  });

  it("is not asked after Start clean deleted the data, although the name stays", async () => {
    const w = await world();

    expect(await w.reset({ startClean: true })).toEqual({ ok: true, dataDeleted: true });

    expect(w.stored().name).toBe("Jo");
    expect(w.isDue()).toBe(false);
  });

  it("is asked when the confirm link lands before the delete, so Start clean deletes nothing", async () => {
    const w = await world();
    const confirm = await w.confirmToken();
    const send = w.DB.batch;
    vi.spyOn(w.DB, "batch").mockImplementationOnce(async (statements) => {
      await w.caller("u1").account.verifyEmail({ token: confirm });
      return send(statements);
    });

    expect(await w.reset({ startClean: true })).toMatchObject({ ok: true, dataDeleted: false });

    expect(w.isDue()).toBe(true);
    w.expectDataKept();
  });

  it("stays open through a second reset and a sign-in before the owner answered", async () => {
    const w = await world();
    await w.reset();

    await w.reset();
    expect(w.isDue()).toBe(true);
    await w.signInBy("github");
    expect(w.isDue()).toBe(true);
  });

  it("is set by the claim that finishes, not by one that fails part-way", async () => {
    const w = await world();
    w.db.exec("CREATE TRIGGER stop_claim BEFORE DELETE ON oauth_codes BEGIN SELECT RAISE(ABORT, 'no claim'); END");

    await expect(w.reset()).rejects.toThrow("no claim");
    expect(w.isDue()).toBe(false);

    w.db.exec("DROP TRIGGER stop_claim");
    await w.reset();
    expect(w.isDue()).toBe(true);
  });

  it.each([
    ["nothing", "SELECT 1", false],
    ["a currency", "UPDATE auth_users SET currency = 'EUR' WHERE id = 'u1'", false],
    ["a blank name", "UPDATE auth_users SET name = '  ' WHERE id = 'u1'", false],
    ["a name", "UPDATE auth_users SET name = 'Jo' WHERE id = 'u1'", true],
    ["a business name", "UPDATE auth_users SET business_name = 'Studio' WHERE id = 'u1'", true],
    ["a tax ID", "UPDATE auth_users SET ein = '12-3456789' WHERE id = 'u1'", true],
    ["an address", "UPDATE auth_users SET address = '1 Main St' WHERE id = 'u1'", true],
    ["a logo", "UPDATE auth_users SET logo = 'data:image/png;base64,AA==' WHERE id = 'u1'", true],
    ["payment instructions", "UPDATE auth_users SET payment_instructions = 'ACH' WHERE id = 'u1'", true],
    ["a tax name", "UPDATE auth_users SET tax_name = 'VAT' WHERE id = 'u1'", true],
    ["a tax rate", "UPDATE auth_users SET tax_rate = 2000 WHERE id = 'u1'", true],
    ["a tax number", "UPDATE auth_users SET tax_number = 'GB1' WHERE id = 'u1'", true],
  ])("follows what there is to check when the account holds %s", async (_what, onlyDetail, asked) => {
    const w = await world();
    w.db.exec(`${EMPTY_SETTINGS}; UPDATE auth_users SET name = NULL, currency = 'USD' WHERE id = 'u1'; ${onlyDetail}`);

    await w.reset();

    expect(w.isConfirmed()).toBe(true);
    expect(w.isDue()).toBe(asked);
  });

  it("changes no name, business detail or payment instruction, and closing changes only its own value", async () => {
    const w = await world();
    const before = { name: w.stored().name, ...w.settings() };

    await w.reset();
    expect({ name: w.stored().name, ...w.settings() }).toEqual(before);

    const claimed = w.stored();
    await w.caller("u1").account.closeDetailsCheck();
    expect(w.stored()).toEqual({ ...claimed, details_check_due: 0 });
  });
});

describe("The line under Business name", () => {
  async function card(change: string) {
    const w = await world();
    w.db.exec(change);
    const answer = await w.caller("u1").account.me();
    // As the browser gets it: dates arrive as text. Jo is not confirmed here.
    const me = { ...answer, created_at: answer.created_at.toISOString(), email_verified_at: null };
    return renderToStaticMarkup(createElement(BusinessDetailsCard, { me }));
  }

  it("shows the name that prints, with a link to Your account, while the business name is empty", async () => {
    const markup = await card(EMPTY_SETTINGS);

    expect(markup).toContain("Left empty, your invoices show “Jo”.");
    expect(markup).toContain("Change that name under");
    expect(markup).toMatch(/<a href="#account"[^>]*>Your account<\/a>/);
    expect(markup).toContain('aria-describedby="businessName-prints"');
  });

  it("is not there with a business name", async () => {
    const markup = await card("UPDATE auth_users SET business_name = 'Studio' WHERE id = 'u1'");

    expect(markup).not.toContain("Left empty, your invoices show");
    expect(markup).not.toContain("businessName-prints");
  });

  it("has no link on a demo account, whose name cannot change yet", async () => {
    const markup = await card(`${EMPTY_SETTINGS}; UPDATE auth_users SET is_demo = 1, name = 'Demo' WHERE id = 'u1'`);

    expect(markup).toContain("Left empty, your invoices show “Demo”.");
    expect(markup).not.toContain("Change that name under");
    expect(markup).not.toContain('href="#account"');
  });
});
