import type { Page } from "@playwright/test";

import {
  anonymous,
  auditPage,
  expect,
  gotoClient,
  invoiceTodayByApi,
  linkIn,
  mailTo,
  savedInvoices,
  seedFirstDay,
  test,
  trpc,
} from "./helpers";

/**
 * The owner of an address opens the confirm link in a browser that is not signed in to the account: they choose a new
 * password in the same step, the earlier password and shared links stop working, and the work is all there.
 */

const NEW_PASSWORD = "E2e-Claimed-Password-2026";
const INVOICE = "INV-CLAIM-1";
const CHOOSE = "Choose a new password to confirm this email address.";
const OWN_ACCOUNT = "Did you create this account yourself? Sign in first, then open this link again.";
const DONE =
  "Thank you. Your email address is confirmed and your new password is saved. We signed this account out everywhere and turned off the timesheet and invoice links made before. Sign in with your new password.";

async function logIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}

async function choosePassword(page: Page, password: string, again: string) {
  await page.getByLabel("New password", { exact: true }).fill(password);
  await page.getByLabel("New password again").fill(again);
  await page.getByRole("button", { name: "Save password and confirm" }).click();
}

test("the confirm link in a browser that is not signed in sets a new password", async ({
  page,
  browser,
  isPhone,
}, testInfo) => {
  const { user, date } = await seedFirstDay(page, { rate: 10_000, minutes: [60] });
  const sheet = await trpc<{ token: string }>(page, "timesheetShare.create", { from: date, to: date });
  const { id: invoiceId } = await invoiceTodayByApi(page, INVOICE);
  const bill = await trpc<{ token: string }>(page, "invoiceLink.create", { invoiceId });
  const shared = [`/timesheet/${sheet.token}`, `/invoice/${bill.token}`];
  const unavailable = /isn't available any more/i;

  const context = await anonymous(browser, testInfo);
  const owner = await context.newPage();
  const link = linkIn((await mailTo(user.email, /Confirm your email/)).text, "/verify-email?token=");

  await test.step("loading the link, twice, confirms nothing", async () => {
    for (let load = 0; load < 2; load++) {
      await owner.goto(link);
      await expect(owner.getByText(CHOOSE)).toBeVisible();
    }
    await expect(owner.getByText(OWN_ACCOUNT)).toBeVisible();
    await auditPage(owner, "confirm with a new password", isPhone);
    await page.goto("/dashboard/account#account");
    await expect(page.getByText(/Not confirmed yet\./)).toBeVisible();
    for (const address of shared) {
      await owner.goto(address);
      await expect(owner.getByRole("heading", { name: unavailable })).toHaveCount(0);
    }
  });

  await test.step("two different passwords send nothing; a valid one confirms", async () => {
    await owner.goto(link);
    await expect(owner.getByRole("button", { name: "Save password and confirm" })).toBeEnabled();
    await choosePassword(owner, NEW_PASSWORD, `${NEW_PASSWORD}-typo`);
    await expect(owner.getByText("The two passwords are not the same.")).toBeVisible();
    await choosePassword(owner, NEW_PASSWORD, NEW_PASSWORD);
    await expect(owner.getByText(DONE, { exact: true })).toBeVisible();
  });

  await test.step("the earlier password is refused and the new one signs in", async () => {
    await owner.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(owner).toHaveURL(/\/auth\/v2\/login/);
    await logIn(owner, user.email, user.password);
    await expect(owner.getByText("Wrong email or password.")).toBeVisible();
    await logIn(owner, user.email, NEW_PASSWORD);
    await expect(owner).toHaveURL(/dashboard/);
  });

  await test.step("the links made before are off, and the client and the invoice are there", async () => {
    for (const address of shared) {
      await owner.goto(address);
      await expect(owner.getByRole("heading", { name: unavailable })).toBeVisible();
    }
    await gotoClient(owner, "Acme Studio");
    expect((await savedInvoices(owner)).map((invoice) => invoice.number)).toContain(INVOICE);
  });

  await context.close();
});
