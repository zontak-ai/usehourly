import { expect, type Page, test } from "@playwright/test";

import { YEAR_SECTIONS } from "../src/lib/year-sections";
import { MONTHS } from "../src/lib/year-summary-rows";
import { seedPaidDayOf2025, shownMonth, startDemo, YEAR_REPORT_CLOCK_DAYS } from "./helpers";

/**
 * The Year summary as a split view, like Account: the sections as rows on the left (each a link to its #address), the
 * chosen one on the right; a phone shows the list, then the section with "‹ Year summary". Printing prints them all.
 */
const SHOWN = YEAR_SECTIONS.filter((s) => s.id !== "expenses"); // Expenses is switched off in this release
const list = (page: Page) => page.getByRole("navigation", { name: "Year summary sections" });
const pane = (page: Page, label: string) => page.getByRole("heading", { level: 2, name: label, exact: true });

test("each section opens from the list, the address names it, and reload and Back keep it", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await startDemo(page);
  await page.goto("/dashboard/report?period=tax");
  await expect(page.getByRole("heading", { level: 1, name: /^Year summary · \d{4}$/ })).toBeVisible();

  if (phone) {
    // A phone with no #part shows the list, and no section yet.
    await expect(list(page)).toBeVisible();
    await expect(pane(page, "Your year")).toBeHidden();
  } else {
    // A wide screen with no #part shows Your year beside the list, its row marked as the current one.
    await expect(pane(page, "Your year")).toBeVisible();
    await expect(list(page).getByRole("link", { name: /^Your year/ })).toHaveAttribute("aria-current", "page");
  }

  for (const s of SHOWN) {
    const row = list(page).getByRole("link", { name: new RegExp(`^${s.label}`) });
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/report\\?period=tax#${s.id}$`));
    await expect(pane(page, s.label)).toBeVisible();
    // Only the chosen section shows; the others wait their turn.
    for (const other of SHOWN.filter((o) => o.id !== s.id)) await expect(pane(page, other.label)).toBeHidden();
    if (phone) {
      await expect(list(page)).toBeHidden();
      await page.getByRole("link", { name: "Year summary", exact: true }).click(); // the phone's "‹ Year summary"
      await expect(page).toHaveURL(/\/dashboard\/report\?period=tax$/);
      await expect(list(page)).toBeVisible();
    } else {
      await expect(row).toHaveAttribute("aria-current", "page");
    }
  }

  // Reload keeps the section; Back returns to where you were (the section before, or a phone's list).
  await list(page)
    .getByRole("link", { name: /^By quarter/ })
    .click();
  await expect(pane(page, "By quarter")).toBeVisible();
  if (phone) await page.getByRole("link", { name: "Year summary", exact: true }).click();
  await list(page)
    .getByRole("link", { name: /^Clients and projects/ })
    .click();
  await expect(pane(page, "Clients and projects")).toBeVisible();
  await page.reload();
  await expect(pane(page, "Clients and projects")).toBeVisible();
  await page.goBack();
  if (phone) {
    await expect(page).toHaveURL(/\/dashboard\/report\?period=tax$/);
    await expect(list(page)).toBeVisible();
  } else {
    await expect(page).toHaveURL(/#quarters$/);
    await expect(pane(page, "By quarter")).toBeVisible();
  }
});

test("?year= and #clients together open that year's clients", async ({ page }) => {
  await startDemo(page);
  const last = new Date().getFullYear(); // the sections show even in a year with no time yet: a sample invoice is issued today
  await page.goto(`/dashboard/report?year=${last}#clients`);
  await expect(page.getByRole("heading", { level: 1, name: `Year summary · ${last}` })).toBeVisible();
  await expect(pane(page, "Clients and projects")).toBeVisible();
  // Picking another section keeps the year in the address.
  if (await list(page).isVisible()) {
    await list(page)
      .getByRole("link", { name: /^By month/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`\\?year=${last}#months$`));
    await expect(page.getByRole("heading", { level: 1, name: `Year summary · ${last}` })).toBeVisible();
  }
});

test("the list's lines and figures come from the year's own numbers", async ({ page }, info) => {
  test.skip(info.project.name === "phone", "the same rows; checked once");
  await startDemo(page);
  await page.goto("/dashboard/report#year");
  // Received leads Your year, and By quarter's figure is the year's Earned, as the Your year lines say.
  const received = await page
    .getByRole("region", { name: /^Money in/ })
    .locator("p")
    .first()
    .innerText();
  await expect(list(page).getByRole("link", { name: /^Your year/ })).toContainText(received);
  await expect(list(page).getByRole("link", { name: /^Your year/ })).toContainText("unpaid");
  const earned = page
    .getByRole("region", { name: /^Money in/ })
    .locator("dt", { hasText: "Earned" })
    .locator("..");
  const earnedValue = await earned.locator("dd").innerText();
  await expect(list(page).getByRole("link", { name: /^By quarter/ })).toContainText(earnedValue);
  await expect(list(page).getByRole("link", { name: /^Clients and projects/ })).toContainText(
    /\d+ clients? · \d+ projects?/,
  );
});

for (const clockDay of YEAR_REPORT_CLOCK_DAYS) {
  test(`#1421: a month's bar opens that month on Time, and By month shows its earned amount (browser clock ${clockDay})`, async ({
    page,
  }, info) => {
    await seedPaidDayOf2025(page, clockDay);
    await page.goto("/dashboard/report?year=2025#year");
    const chart = page.getByRole("region", { name: "Monthly bars" });
    // The only buttons are the Earned/Hours switch: a month is a link, or no control at all.
    await expect(chart.getByRole("button")).toHaveText(["earned", "hours"]);
    const bars = chart.getByRole("link");
    await expect(bars.first()).toBeVisible();
    for (const month of await chart.getByRole("listitem").all()) {
      expect(await month.getByRole("link").count()).toBeLessThanOrEqual(1);
      await expect(month.getByRole("button")).toHaveCount(0);
    }

    const name = await bars.last().innerText();
    const read = /^(\w+): (.+)\. Open \1 (\d{4}) on Time$/.exec(name.trim());
    if (!read) throw new Error(`The bar's name is not as expected: "${name}"`);
    const [, month, earned, year] = read;
    const monthNumber = String(MONTHS.indexOf(month) + 1).padStart(2, "0");

    await bars.last().click();
    await expect(page).toHaveURL(new RegExp(`/dashboard/month\\?date=${year}-${monthNumber}-01&view=month$`));
    await expect(shownMonth(page)).toHaveText(`${month} ${year}`);

    // Time shows the month's hours; on a phone the earned amount is read in By month.
    await page.goto("/dashboard/report?year=2025#months");
    const byMonth = page.getByRole("region", { name: "By month" });
    const rows = byMonth.locator(info.project.name === "phone" ? "ul.sm\\:hidden > li" : "tbody tr");
    const row = rows.filter({ hasText: month });
    await expect(row).toBeVisible();
    await expect(row).toContainText(earned);
  });
}

test("printing prints the whole year: every section, no list", async ({ page }) => {
  await startDemo(page);
  await page.goto("/dashboard/report#invoices");
  await expect(pane(page, "Invoices issued")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  for (const s of SHOWN) await expect(pane(page, s.label)).toBeVisible();
  await expect(list(page)).toBeHidden();
  await expect(page.getByRole("region", { name: "Monthly bars" })).toBeVisible();
  await page.emulateMedia({ media: "screen" });
  await expect(pane(page, "By quarter")).toBeHidden();
});
