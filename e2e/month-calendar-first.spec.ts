import type { Page } from "@playwright/test";

import { expect, firstClient, monthCell, setTheme, startFreshAccount, test, trpc } from "./helpers";

/**
 * Month, calendar first: the calendar is the wider column, each day cell lists its projects' hours (from 1024px), and
 * a "Week of <date>" card adds up the open day's week by project. From 1024px a cell's day total shows from two projects
 * up (issue 1345). March 2026; the clock is Wednesday, March 18.
 */
const MARCH = "/dashboard/month?month=2026-03&date=2026-03-16";

async function seed(page: Page) {
  await startFreshAccount(page, "Acme");
  const { projects } = await firstClient(page);
  const beta = await trpc<{ id: string }>(page, "clients.create", { name: "Beta" });
  const project = (name: string) =>
    trpc<{ id: string }>(page, "project.create", { clientId: beta.id, name, hourlyRate: 0 });
  const design = await project("Design");
  const ops = await project("Ops");
  const docs = await project("Docs");
  const log = (projectId: string, date: string, minutes: number) =>
    trpc(page, "entry.create", { projectId, date, minutes, note: "Work" });
  await log(projects[0].id, "2026-03-16", 90);
  await log(projects[0].id, "2026-03-24", 30);
  await log(design.id, "2026-03-16", 60);
  await log(design.id, "2026-03-18", 120);
  // Four projects on one day, in another week so the week of March 16 keeps its totals.
  for (const id of [projects[0].id, design.id, ops.id, docs.id]) await log(id, "2026-03-10", 15);
}

test("the calendar is wider, cells list project hours and the week card adds up the week", async ({
  page,
  isPhone,
}) => {
  test.skip(isPhone, "wide layout");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.install({ time: new Date("2026-03-18T12:00:00") });
  await seed(page);

  for (const mode of ["light", "dark"] as const) {
    await test.step(`${mode}: columns, cells and the week card`, async () => {
      await page.goto(MARCH);
      await setTheme(page, mode);
      const calendar = page.getByRole("region", { name: "Calendar", exact: true });
      const day = page.getByRole("region", { name: "Monday, March 16", exact: true });
      const week = page.getByRole("region", { name: "Week of Mar 16", exact: true });
      await expect(week).toBeVisible();

      const cal = await calendar.boundingBox();
      const dayBox = await day.boundingBox();
      const share = (cal?.width ?? 0) / ((cal?.width ?? 0) + (dayBox?.width ?? 1));
      expect(share).toBeGreaterThan(0.5);
      expect(share).toBeLessThan(0.6);

      const monday = monthCell(page, "2026-03-16");
      expect((await monday.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(90);
      await expect(monday.locator("[data-day-project]")).toHaveText(["1:30", "1:00"]);
      await expect(monday.locator("[data-day-total]")).toBeVisible();
      await expect(monday.locator("[data-day-total]")).toHaveText("2:30");
      await expect(monday).toHaveAccessibleName(/^2026-03-16: 2:30/);
      // One project: its line is the day's time, so the total is not shown a second time.
      const single = monthCell(page, "2026-03-18");
      await expect(single.locator("[data-day-project]")).toHaveText(["2:00"]);
      await expect(single.locator("[data-day-project]")).toBeVisible();
      await expect(single.locator("[data-day-total]")).toBeHidden();
      await expect(single).toHaveAccessibleName(/^2026-03-18: 2:00/);

      const design = week.locator("[data-week-project]").filter({ hasText: "Design" });
      await expect(design.locator('[data-week-day="Mon"]')).toHaveText("1:00");
      await expect(design.locator('[data-week-day="Wed"]')).toHaveText("2:00");
      await expect(design.locator("[data-week-project-total]")).toHaveText("3:00");
      const acme = week.locator("[data-week-project]").filter({ hasNotText: "Design" });
      await expect(acme.locator('[data-week-day="Mon"]')).toHaveText("1:30");
      await expect(acme.locator("[data-week-project-total]")).toHaveText("1:30");
      await expect(week.locator("[data-week-total-card]")).toHaveText("4:30");
      await page.screenshot({ path: `e2e/report/month-calendar-first/month-1440-${mode}.png`, fullPage: true });
    });
  }

  await test.step("a day with four projects shows three lines and +1 more", async () => {
    const busy = monthCell(page, "2026-03-10");
    await expect(busy.locator("[data-day-project]")).toHaveCount(3);
    await expect(busy).toContainText("+1 more");
    await expect(busy.locator("[data-day-total]")).toBeVisible();
    await expect(busy.locator("[data-day-total]")).toHaveText("1:00");
  });

  await test.step("another day opens its own week; an empty week says so", async () => {
    await monthCell(page, "2026-03-24").click();
    const next = page.getByRole("region", { name: "Week of Mar 23", exact: true });
    await expect(next.locator("[data-week-total-card]")).toHaveText("0:30");
    await expect(next.locator("[data-week-project]")).toHaveCount(1);
    await monthCell(page, "2026-03-02").click();
    await expect(page.getByRole("region", { name: "Week of Mar 2", exact: true })).toContainText("No time this week.");
  });

  await test.step("below 1024px a day with one project shows its time as the total", async () => {
    await page.setViewportSize({ width: 1023, height: 900 });
    const single = monthCell(page, "2026-03-18");
    await expect(single.locator("[data-day-project]")).toBeHidden();
    await expect(single.locator("[data-day-total]")).toBeVisible();
    await expect(single.locator("[data-day-total]")).toHaveText("2:00");
  });
});
