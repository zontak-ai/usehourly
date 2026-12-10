import type { Page } from "@playwright/test";

import { dayPanel, expect, firstClient, monthCell, startFreshAccount, test, trpc } from "./helpers";

/**
 * A working day on the one Month page (issue 688, epic 672), the way a person works: open the page, log time today,
 * open a past day, change an entry, and watch the day's cell, its week's total and the month's total follow. The clock
 * is pinned to Wednesday, March 18, 2026, so no date depends on the real today. Desktop and phone (the day as a sheet
 * under the grid).
 */
const TODAY = "2026-03-18";
const MONDAY = "2026-03-16";

const weekTotal = (page: Page) =>
  page.getByRole("region", { name: "Calendar", exact: true }).locator("[data-week-total]").nth(3);
const monthWords = (page: Page) => page.getByRole("progressbar", { name: "Hours this month" });

test("log today, fix a past day, and the day, week and month totals follow", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: MONDAY, minutes: 120, note: "Planning" });
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  await page.goto("/dashboard/month");

  await test.step("the Month grid shows today open in the day panel; the week and month hold Monday's 2:00", async () => {
    await expect(dayPanel(page)).toHaveAccessibleName("Wednesday, March 18");
    await expect(monthCell(page, TODAY)).toHaveAttribute("aria-pressed", "true");
    await expect(weekTotal(page)).toContainText("Week of Mar 16: 2:00");
    await expect(monthWords(page)).toHaveAttribute("aria-valuetext", /^2 h of /);
  });

  await test.step("add 1 h today: today's cell, the week and the month are each up by 1 h", async () => {
    await dayPanel(page).getByRole("button", { name: "1 hour", exact: true }).click();
    await dayPanel(page)
      .getByRole("button", { name: /^Log time/ })
      .click();
    await expect(monthCell(page, TODAY)).toHaveAccessibleName(new RegExp(`^${TODAY}: 1:00`));
    await expect(weekTotal(page)).toContainText("Week of Mar 16: 3:00");
    await expect(monthWords(page)).toHaveAttribute("aria-valuetext", /^3 h of /);
  });

  await test.step("open Monday and change 2 h to 3 h: its cell, the week and the month are each up by 1 h", async () => {
    await monthCell(page, MONDAY).click();
    const monday = dayPanel(page);
    await expect(monday).toHaveAccessibleName("Monday, March 16");
    const row = monday.getByRole("listitem").filter({ hasText: "Planning" });
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    await row.getByLabel("Time", { exact: true }).fill("3:00");
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect(monthCell(page, MONDAY)).toHaveAccessibleName(new RegExp(`^${MONDAY}: 3:00`));
    await expect(weekTotal(page)).toContainText("Week of Mar 16: 4:00");
    await expect(monthWords(page)).toHaveAttribute("aria-valuetext", /^4 h of /);
  });
});
