import type { Page } from "@playwright/test";

import { auditPage, downloadEverything, expect, startFreshAccount, test, trpc } from "./helpers";

/**
 * Account as a split view like Clients (issue 283): the sections on the left, each a link with one status line, the
 * chosen section on the right. The section is the address's #part, so a reload, a link and a search result open it; on
 * a phone the list and the section are two screens with "‹ Account" between them.
 */
const sections = (page: Page) => page.getByRole("navigation", { name: "Account sections" });
const heading = (page: Page, name: string) => page.getByRole("heading", { name, level: 2 });

const ROWS = [
  ["Your account", "account", /Confirm your email/],
  ["Invoices", "invoices", /USD · no business name yet/],
  ["Your data", "data", /1 client · 1 project/],
  ["API tokens & AI", "ai", /No tokens yet/],
] as const;

test("each section opens from the list, keeps its address on a reload, and the phone has a way back", async ({
  page,
  isPhone,
}) => {
  await startFreshAccount(page, "Acme Studio");
  await page.goto("/dashboard/account");
  await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();

  await test.step("with no #part a wide screen opens Your account; a phone shows only the list", async () => {
    await expect(sections(page)).toBeVisible();
    if (isPhone) await expect(heading(page, "Your account")).toBeHidden();
    else await expect(heading(page, "Your account")).toBeVisible();
    await auditPage(page, "account-list", isPhone);
  });

  await test.step("every row says its status, and opening it changes the address and shows only that section", async () => {
    for (const [name, id, status] of ROWS) {
      const row = sections(page).getByRole("link", { name: new RegExp(`^${name}`) });
      await expect(row).toContainText(status);
      await row.click();
      await expect(page).toHaveURL(new RegExp(`/dashboard/account#${id}$`));
      await expect(heading(page, name)).toBeVisible();
      for (const [other] of ROWS) if (other !== name) await expect(heading(page, other)).toHaveCount(0);
      if (isPhone) {
        await expect(sections(page)).toBeHidden();
        await page.getByRole("link", { name: "Account", exact: true }).click();
        await expect(page).toHaveURL(/\/dashboard\/account$/);
        await expect(sections(page)).toBeVisible();
        await expect(heading(page, name)).toBeHidden();
      } else {
        await expect(row).toHaveAttribute("aria-current", "page");
      }
    }
  });

  await test.step("a reload keeps the section; Back returns to the screen before", async () => {
    await page.goto("/dashboard/account#data");
    // The page is already on /dashboard/account, so this goto only changes the #part: wait until it has landed, or
    // the reload can load the address from before.
    await expect(page).toHaveURL(/\/dashboard\/account#data$/);
    await expect(heading(page, "Your data")).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard\/account#data$/);
    await expect(heading(page, "Your data")).toBeVisible();
    // On a phone the list is a screen of its own: go back to it first.
    if (isPhone) await page.getByRole("link", { name: "Account", exact: true }).click();
    await sections(page)
      .getByRole("link", { name: /^Invoices/ })
      .click();
    await expect(heading(page, "Invoices")).toBeVisible();
    await page.goBack();
    // a phone goes back to the list it came from, a wide screen to the section before
    if (isPhone) await expect(sections(page)).toBeVisible();
    else await expect(heading(page, "Your data")).toBeVisible();
    await auditPage(page, "account-section", isPhone);
  });

  await test.step("the old #claim address opens Your account", async () => {
    await page.goto("/dashboard/account#claim");
    await expect(heading(page, "Your account")).toBeVisible();
  });

  await test.step("Support is the last row; it opens the donation page in a new tab and says so", async () => {
    if (isPhone) await page.goto("/dashboard/account");
    const support = sections(page).getByRole("link", { name: /^Support UseHourly/ });
    await expect(support).toHaveAttribute("target", "_blank");
    await expect(support).toHaveAttribute("href", /^https:\/\//);
    await expect(support).toHaveAccessibleName(/opens in a new tab/);
  });
});

test("the line under Business name leads to Your account, which stays open after the name is saved", async ({
  page,
}) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/account");
  await sections(page)
    .getByRole("link", { name: /^Invoices/ })
    .click();
  await expect(page.getByLabel("Business name")).toHaveValue("");
  await page.getByText("Left empty, your invoices show").getByRole("link", { name: "Your account" }).click();
  const name = page.getByLabel("Name", { exact: true });
  await expect(name).toBeVisible();
  await name.fill("Jo Renamed");
  await page.getByRole("button", { name: "Save", exact: true }).click();

  // The top bar's name comes from the layout, so the refresh after the save has been applied.
  await expect(page.getByRole("button", { name: "Account menu for Jo Renamed" })).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/account#account$/);
  await expect(name).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(/\/dashboard\/account#account$/);
  await expect(name).toBeVisible();
});

test("the setup figure stands beside its bar, not on it, on a wide screen and on a phone", async ({ page }) => {
  await startFreshAccount(page);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/dashboard/account#account");
    const setup = page.getByRole("region", { name: "Account setup" });
    const figure = setup.getByText("1/2", { exact: true });
    await expect(figure).toBeVisible();
    const [words, bar] = await Promise.all([
      figure.boundingBox(),
      setup.getByRole("img", { name: "1 of 2 set up" }).boundingBox(),
    ]);
    if (!words || !bar) throw new Error(`the figure or its bar is not drawn at ${width} px`);
    const overlaps =
      words.x < bar.x + bar.width &&
      bar.x < words.x + words.width &&
      words.y < bar.y + bar.height &&
      bar.y < words.y + words.height;
    expect(overlaps, `"1/2" is drawn over its bar at ${width} px`).toBe(false);
    const sideways = await page.locator("html").evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(sideways, `scrolls sideways at ${width} px`).toBeLessThanOrEqual(0);
  }
});

/** How long the account request is held, so the page shows its loading state while it starts up after a reload. */
const SLOW_ME_MS = 2_000;

test("a reload of a #section address opens it on a phone, even when the account loads slowly", async ({
  page,
  isPhone,
}) => {
  test.skip(!isPhone, "a phone shows the list and the section as two screens; a wide screen shows both");
  await startFreshAccount(page);
  await page.goto("/dashboard/account#data");
  await expect(heading(page, "Your data")).toBeVisible();
  await page.route("**/api/trpc/**account.me**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, SLOW_ME_MS));
    await route.continue();
  });
  await page.reload();
  await expect(page).toHaveURL(/\/dashboard\/account#data$/);
  await expect(heading(page, "Your data")).toBeVisible();
  await expect(sections(page)).toBeHidden();
});

test("Your data: Download everything loads its zip code on the click and downloads every entry", async ({ page }) => {
  await startFreshAccount(page, "Acme Studio");
  const res = await page.request.get("/api/trpc/clients.list");
  const clients = ((await res.json()) as { result: { data: { projects: { id: string }[] }[] } }).result.data;
  const note = "Logo concepts";
  await trpc(page, "entry.create", { projectId: clients[0].projects[0].id, date: "2026-09-08", minutes: 90, note });

  await page.goto("/dashboard/account#data");
  const card = page.getByRole("region", { name: "Download everything" });
  await expect(card).toBeVisible();
  const csv = await downloadEverything(page, card);
  expect(csv).toContain("2026-09-08");
  expect(csv).toContain(note);
  await expect(page.getByText("Downloaded 1 entry for 1 client.")).toBeVisible();
});

test("a setting found by search opens its section, also from the Account page itself", async ({ page }) => {
  await startFreshAccount(page);
  const box = page.getByRole("combobox", { name: /Search pages, settings/ });
  await page.goto("/dashboard/account#ai");
  await expect(heading(page, "API tokens & AI")).toBeVisible();
  await page
    .getByRole("button", { name: "Search", exact: true })
    .filter({ hasText: /Search settings/ })
    .click();
  await box.fill("currency");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#invoices$/);
  await expect(heading(page, "Invoices")).toBeVisible();
  await expect(heading(page, "API tokens & AI")).toBeHidden();

  // from another page too
  await page.goto("/dashboard/month");
  await page.locator("header").getByRole("button", { name: "Search", exact: true }).click();
  await box.fill("export");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\/account#data$/);
  await expect(heading(page, "Your data")).toBeInViewport({ timeout: 15_000 });
});
