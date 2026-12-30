import type { Browser, Page, TestInfo } from "@playwright/test";

import {
  anonymous,
  auditPage,
  expect,
  firstClient,
  gotoClient,
  holdRoute,
  invoiceTodayByApi,
  linkIn,
  mailTo,
  SLOW,
  savedInvoices,
  seedFirstDay,
  setTheme,
  signUpByApi,
  test,
  trpc,
} from "./helpers";

/**
 * The owner of an address opens the confirm link in a browser that is not signed in to the account: they choose a new
 * password in the same step, the earlier password and shared links stop working, and the work is all there.
 *
 * The owner of a never-confirmed account who opens a password-reset link is asked to keep its data (the default) or to
 * start clean, and only the red button deletes.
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

/** Fills the new password in both boxes (`again` differs to try a typing error) and presses the button so named. */
async function choosePassword(page: Page, button: string, again = NEW_PASSWORD) {
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("New password again").fill(again);
  await page.getByRole("button", { name: button }).click();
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
    await choosePassword(owner, "Save password and confirm", `${NEW_PASSWORD}-typo`);
    await expect(owner.getByText("The two passwords are not the same.")).toBeVisible();
    await choosePassword(owner, "Save password and confirm");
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

const QUESTION = "This account already has data from before the email was confirmed. Keep it, or start clean?";
const WARNING =
  "Deletes all clients, projects, time entries, invoices and invoice settings in this account. Client credits and hours logged here by team members go too. Expenses stay, but lose their client. This can't be undone.";
const CHECK_NAME = "After you log in, check the name on your account: it prints on your invoices.";
const SIGNED_OUT = "You were signed out everywhere. Log in with the new password.";
const KEPT = `Your password is changed and your data was kept. ${SIGNED_OUT} ${CHECK_NAME}`;
const DELETED = `Your password is changed, and the clients, projects, time entries, invoices and invoice settings in this account were deleted. ${SIGNED_OUT} ${CHECK_NAME}`;
const NOT_DELETED = `This account is already confirmed, so nothing was deleted. Your new password is saved. ${SIGNED_OUT} ${CHECK_NAME}`;
const RESET = "Your password is changed, and you were signed out everywhere. Log in with the new one.";
const SAVE = "Save new password";
const DELETE = "Delete data and save password";
/** A phone and a desktop width, set on the opened page in both projects. */
const WIDTHS = [390, 1280];
const PHONE_WIDTH = WIDTHS[0];
/** The wide width of the question's screenshots (issue 1302). */
const DESKTOP_WIDTH = 1440;

/** A never-confirmed account with a client, time and an invoice; `page` then leaves the app (a reset signs it out). */
async function seedBilledAccount(page: Page) {
  const { user } = await seedFirstDay(page, { rate: 10_000, minutes: [60] });
  await invoiceTodayByApi(page, INVOICE);
  await page.goto("about:blank");
  return user;
}

/** Asks for a reset link of the address and opens it in a browser that is not signed in. */
async function openResetLink(
  { page, browser, testInfo }: { page: Page; browser: Browser; testInfo: TestInfo },
  email: string,
) {
  await trpc(page, "account.requestPasswordReset", { email });
  const link = linkIn((await mailTo(email, /Reset your UseHourly password/)).text, "/reset-password?token=");
  const context = await anonymous(browser, testInfo);
  const owner = await context.newPage();
  await owner.goto(link);
  // Off until the page's script runs.
  await expect(owner.getByRole("button", { name: SAVE })).toBeEnabled();
  return { context, owner };
}

/** From the screen after a reset to the opened Month page, signed in with the new password. */
async function logInAfterReset(page: Page, email: string) {
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page).toHaveURL(/\/auth\/v2\/login/);
  await logIn(page, email, NEW_PASSWORD);
  // Every sign-in goes to /dashboard first, which draws the layout (and the question in it) around an empty page until
  // the browser has fetched Month.
  await expect(page).toHaveURL(/\/dashboard\/month$/);
  await expect(page.getByRole("heading", { name: "Monthly calendar", level: 1 })).toBeVisible();
}

/** The question about the invoice details, on every dashboard page after a claim that kept data (issue 1302). */
const detailsCheck = (page: Page) => page.getByRole("note", { name: "Check your invoice details" });

/** The save of the answer: the question hides before it, so leaving the page earlier could cut it off. */
const answerSaved = (page: Page) =>
  page.waitForResponse((response) => response.url().includes("account.closeDetailsCheck"));

/** A never-confirmed account claimed by a reset that keeps its data, signed in with the new password. */
async function claimKeepingData(fixtures: { page: Page; browser: Browser; testInfo: TestInfo }) {
  const user = await seedBilledAccount(fixtures.page);
  const { context, owner } = await openResetLink(fixtures, user.email);
  await choosePassword(owner, SAVE);
  await expect(owner.getByText(KEPT, { exact: true })).toBeVisible();
  await logInAfterReset(owner, user.email);
  await expect(detailsCheck(owner)).toBeVisible();
  return { context, owner };
}

test("Check details in the question opens Account > Invoices and closes it", async ({ page, browser }, testInfo) => {
  const { context, owner } = await claimKeepingData({ page, browser, testInfo });
  await gotoClient(owner, "Acme Studio");

  const saved = answerSaved(owner);
  await detailsCheck(owner).getByRole("link", { name: "Check details" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(owner).toHaveURL(/\/dashboard\/account#invoices$/);
  await expect(owner.getByRole("heading", { name: "Invoices", level: 2 })).toBeVisible();
  await expect(detailsCheck(owner)).toHaveCount(0);

  await owner.reload();
  await expect(owner.getByRole("heading", { name: "Invoices", level: 2 })).toBeVisible();
  await expect(detailsCheck(owner)).toHaveCount(0);
  await context.close();
});

test("Check details on the Account page keeps Invoices open after the save", async ({ page, browser }, testInfo) => {
  const { context, owner } = await claimKeepingData({ page, browser, testInfo });
  const invoices = owner.getByRole("heading", { name: "Invoices", level: 2 });
  await owner.goto("/dashboard/account");
  // The list shows once the page's script has run and the account has loaded.
  await expect(owner.getByRole("navigation", { name: "Account sections" })).toBeVisible();

  const saved = answerSaved(owner);
  // The refresh of the page after the save, not a prefetch.
  const refreshed = owner.waitForResponse((response) => {
    const headers = response.request().headers();
    return (
      new URL(response.url()).pathname === "/dashboard/account" &&
      headers.rsc === "1" &&
      !headers["next-router-prefetch"]
    );
  });
  await detailsCheck(owner).getByRole("link", { name: "Check details" }).click();
  expect((await saved).ok()).toBe(true);
  await (await refreshed).finished();
  await expect(owner).toHaveURL(/\/dashboard\/account#invoices$/);
  await expect(invoices).toBeVisible();
  await expect(detailsCheck(owner)).toHaveCount(0);

  await owner.reload();
  await expect(owner).toHaveURL(/\/dashboard\/account#invoices$/);
  await expect(invoices).toBeVisible();
  await expect(detailsCheck(owner)).toHaveCount(0);
  await context.close();
});

test("a reset link asks to keep or start clean; keeping takes one tap", async ({ page, browser }, testInfo) => {
  const user = await seedBilledAccount(page);
  const { context, owner } = await openResetLink({ page, browser, testInfo }, user.email);
  await expect(owner.getByText(QUESTION)).toBeVisible();
  await expect(owner.getByRole("radio", { name: "Keep my data" })).toBeChecked();

  const sent = owner.waitForRequest((request) => request.url().includes("account.resetPassword"));
  await choosePassword(owner, SAVE);
  const body = (await sent).postData();
  expect(body).toContain(NEW_PASSWORD);
  expect(body).not.toContain("startClean");
  await expect(owner.getByText(KEPT, { exact: true })).toBeVisible();

  // Issue 1309: a slow answer for Month makes the moment between /dashboard and Month long enough that the page checks
  // below fail every time if the log-in step does not wait for Month.
  const month = await holdRoute(owner, "**/dashboard/month*", SLOW);
  await logInAfterReset(owner, user.email);

  await test.step("the app asks once to check the invoice details; screenshots for a person's check", async () => {
    await expect(detailsCheck(owner)).toBeVisible();
    for (const width of [PHONE_WIDTH, DESKTOP_WIDTH]) {
      await owner.setViewportSize({ width, height: 844 });
      await auditPage(owner, `details check, ${width} wide`, width === PHONE_WIDTH);
      for (const theme of ["light", "dark"] as const) {
        await setTheme(owner, theme);
        await owner.screenshot({
          path: `e2e/report/details-check/${testInfo.project.name}-${width}-${theme}.png`,
          fullPage: true,
          caret: "initial",
        });
      }
    }
    // The hold stays set while the page checks run, and ends before Dismiss: its refresh asks for Month again and must
    // not be delayed.
    expect(month.hasArrived()).toBe(true);
    await owner.unrouteAll({ behavior: "wait" });
    const saved = answerSaved(owner);
    await detailsCheck(owner).getByRole("button", { name: "Dismiss" }).click();
    expect((await saved).ok()).toBe(true);
    await expect(detailsCheck(owner)).toHaveCount(0);
  });

  await gotoClient(owner, "Acme Studio");
  expect((await savedInvoices(owner)).map((invoice) => invoice.number)).toContain(INVOICE);
  await owner.reload();
  await expect(owner.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(detailsCheck(owner)).toHaveCount(0);
  await context.close();
});

test("start clean warns first, and only the red button deletes", async ({ page, browser }, testInfo) => {
  const user = await seedBilledAccount(page);
  const { context, owner } = await openResetLink({ page, browser, testInfo }, user.email);
  const startClean = owner.getByRole("radio", { name: "Start clean" });
  const keep = owner.getByRole("radio", { name: "Keep my data" });

  await test.step("both choices at both widths pass the page checks; screenshots for a person's check", async () => {
    for (const width of WIDTHS) {
      await owner.setViewportSize({ width, height: 844 });
      for (const [choice, radio] of [
        ["keep", keep],
        ["start-clean", startClean],
      ] as const) {
        await radio.check();
        await auditPage(owner, `reset, ${choice} picked, ${width} wide`, width === PHONE_WIDTH);
        for (const theme of ["light", "dark"] as const) {
          await setTheme(owner, theme);
          // Its own folder: the screens/ folder is emptied by each run, and the workflow starts a second one.
          await owner.screenshot({
            path: `e2e/report/reset-keep-or-clean/${testInfo.project.name}-${width}-${theme}-${choice}.png`,
            fullPage: true,
            caret: "initial",
          });
        }
      }
    }
  });

  await test.step("picking deletes nothing, and picking Keep again takes the warning away", async () => {
    await expect(owner.getByText(WARNING, { exact: true })).toBeVisible();
    await expect(owner.getByRole("button", { name: DELETE })).toHaveAttribute("data-variant", "danger");
    expect(await firstClient(page)).toBeDefined();
    expect((await savedInvoices(page)).map((invoice) => invoice.number)).toContain(INVOICE);
    await keep.check();
    await expect(owner.getByRole("button", { name: SAVE })).toBeVisible();
    await expect(owner.getByText(WARNING)).toHaveCount(0);
  });

  await test.step("two different passwords send nothing", async () => {
    let resets = 0;
    owner.on("request", (request) => {
      if (request.url().includes("account.resetPassword")) resets++;
    });
    await startClean.check();
    await choosePassword(owner, DELETE, `${NEW_PASSWORD}-typo`);
    await expect(owner.getByText("The two passwords are not the same.")).toBeVisible();
    expect(resets).toBe(0);
  });

  await test.step("the red button deletes and saves the password", async () => {
    await choosePassword(owner, DELETE);
    await expect(owner.getByText(DELETED, { exact: true })).toBeVisible();
    await logInAfterReset(owner, user.email);
    expect(await firstClient(owner)).toBeUndefined();
    expect(await savedInvoices(owner)).toEqual([]);
    await expect(detailsCheck(owner)).toHaveCount(0);
  });

  await context.close();
});

test("start clean on an account confirmed meanwhile deletes nothing", async ({ page, browser }, testInfo) => {
  const { user } = await seedFirstDay(page, { rate: 10_000, minutes: [60] });
  const { context, owner } = await openResetLink({ page, browser, testInfo }, user.email);
  await owner.getByRole("radio", { name: "Start clean" }).check();

  // The account's own signed-in browser uses its confirm link.
  await page.goto(linkIn((await mailTo(user.email, /Confirm your email/)).text, "/verify-email?token="));
  await page.getByRole("button", { name: "Confirm my email" }).click();
  await expect(page.getByText(/Your email address is confirmed\./)).toBeVisible();

  await choosePassword(owner, DELETE);
  await expect(owner.getByText(NOT_DELETED, { exact: true })).toBeVisible();
  await logInAfterReset(owner, user.email);
  await gotoClient(owner, "Acme Studio");
  // Confirmed by its own browser before the reset: nothing to ask.
  await expect(detailsCheck(owner)).toHaveCount(0);
  await context.close();
});

test("a reset link of an account without data asks nothing", async ({ page, browser }, testInfo) => {
  const user = await signUpByApi(page);
  const { context, owner } = await openResetLink({ page, browser, testInfo }, user.email);
  await expect(owner.getByText(QUESTION)).toHaveCount(0);
  await expect(owner.getByRole("radio")).toHaveCount(0);

  // Calls, not HTTP requests: two calls of the same moment share one batched request, whose path names both.
  const calls: string[] = [];
  owner.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/trpc/")) calls.push(...pathname.slice("/api/trpc/".length).split(","));
  });
  await owner.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD);
  await owner.getByLabel("New password again").fill(NEW_PASSWORD);
  await owner.getByRole("button", { name: SAVE }).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await expect(owner.getByText(RESET, { exact: true })).toBeVisible();
  expect(calls.filter((name) => name === "account.resetPassword")).toHaveLength(1);
  await expect(owner.getByText(/This link has expired/)).toHaveCount(0);
  await context.close();
});
