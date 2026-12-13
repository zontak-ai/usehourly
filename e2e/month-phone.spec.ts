import type { Page } from "@playwright/test";

import { expect, firstClient, setTheme, startFreshAccount, test, trpc } from "./helpers";

/**
 * Month on a phone (issue 675): a compact grid (rows about 48 px, the hours in 12 px, the week totals in a 40 px column
 * at the end of each row) and the day as a sheet under it. Every day cell stays a 44 px touch target. Checked at 390 px
 * wide, light and dark. March 2026, so no date depends on the real today.
 */
const MARCH = "/dashboard/month?month=2026-03&date=2026-03-16";

const cell = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^${date}: `) });

test("the phone grid is compact with a week column, and the day sits under it as a sheet", async ({
  page,
  isPhone,
}) => {
  test.skip(!isPhone, "phone layout");
  await page.setViewportSize({ width: 390, height: 844 });
  await startFreshAccount(page, "Acme");
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-16", minutes: 90, note: "Kickoff" });
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-17", minutes: 120, note: "Build" });

  for (const mode of ["light", "dark"] as const) {
    await test.step(`${mode}: cells, hours, week column and the day sheet`, async () => {
      await setTheme(page, mode);
      await page.goto(MARCH);
      const monday = cell(page, "2026-03-16");
      await expect(monday).toHaveAccessibleName(/^2026-03-16: 1:30/);

      const box = await monday.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 99).toBeLessThanOrEqual(56); // compact: about 48 px

      const hours = monday.locator("[data-day-total]");
      expect(await hours.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");

      // The week of Mar 16 (3:30) is a column at the end of its row, a 40 px track whose ribbon sits 2 px apart from Sunday (38 px), level with the row.
      const week = page
        .getByRole("region", { name: "Calendar", exact: true })
        .locator("[data-week-total]")
        .filter({ hasText: "3:30" });
      const weekBox = await week.boundingBox();
      expect(Math.round(weekBox?.width ?? 0)).toBe(38);
      expect(Math.abs((weekBox?.y ?? 0) - (box?.y ?? 0))).toBeLessThan(2);
      expect(weekBox?.x ?? 0).toBeGreaterThan(box?.x ?? 0);

      // The day is a sheet under the grid, the full width of the page.
      const grid = await page.getByRole("region", { name: "Calendar", exact: true }).boundingBox();
      const day = page.getByRole("region", { name: "Monday, March 16", exact: true });
      const dayBox = await day.boundingBox();
      expect(dayBox?.y ?? 0).toBeGreaterThan((grid?.y ?? 0) + (grid?.height ?? 0) - 1);
      expect(dayBox?.width ?? 0).toBeGreaterThan(330);
      await expect(day.getByLabel("Time to add")).toBeVisible();

      // The week card comes after the day, full width, with the week's 3:30; nothing scrolls sideways.
      const weekCard = page.getByRole("region", { name: "Week of Mar 16", exact: true });
      const weekCardBox = await weekCard.boundingBox();
      expect(weekCardBox?.y ?? 0).toBeGreaterThan((dayBox?.y ?? 0) + (dayBox?.height ?? 0) - 1);
      expect(weekCardBox?.width ?? 0).toBeGreaterThan(330);
      await expect(weekCard.locator("[data-week-total-card]")).toHaveText("3:30");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await page.screenshot({ path: `e2e/report/month-phone/month-390-${mode}.png`, fullPage: true });
    });
  }
});
