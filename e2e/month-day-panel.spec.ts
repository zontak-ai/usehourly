import type { Page } from "@playwright/test";

import { expect, firstClient, startFreshAccount, test, trpc } from "./helpers";

/**
 * Month's day panel (issue 692, the rest of 673): today is open by default with the Log time form already open, a
 * picked day shows "Back to today", and the grid's numbers follow every change. The clock is pinned to Wednesday
 * March 18, 2026, so no date depends on the real today.
 */
const TODAY = "2026-03-18";

const cell = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^${date}: `) });
const dayRegion = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("a working day on Month: log today, fix a past day, back to today, and the timer shows on another day", async ({
  page,
}) => {
  await startFreshAccount(page, "Acme");
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-16", minutes: 60, note: "Kickoff" });
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  await page.goto("/dashboard/month");

  const today = dayRegion(page, "Wednesday, March 18");
  await test.step("today is open, its form is open, and the header keeps the count, ‹ › and no total yet", async () => {
    await expect(today).toBeVisible();
    await expect(today.getByText("No entries yet")).toBeVisible();
    await expect(today.getByRole("button", { name: "Previous day" })).toBeVisible();
    await expect(today.getByRole("button", { name: "Next day" })).toBeVisible();
    await expect(today.getByLabel("Time to add")).toBeVisible();
    await expect(today.getByRole("region", { name: "Timer" })).toBeVisible(); // today: the timer is in the form
    await expect(page.getByRole("button", { name: "Back to today" })).toHaveCount(0);
  });

  await test.step("log 1:30 today: the entry, the Total chip and the grid's number follow", async () => {
    await today.getByLabel("Time to add").fill("1:30");
    await today.getByLabel("Description").fill("Design review");
    await today.getByRole("button", { name: /^Log time/ }).click();
    await expect(today).toContainText("Design review");
    await expect(today.getByText("1 entry")).toBeVisible();
    await expect(today.getByText("Total")).toBeVisible();
    await expect(cell(page, TODAY)).toHaveAccessibleName(new RegExp(`^${TODAY}: 1:30`));
  });

  const monday = dayRegion(page, "Monday, March 16");
  await test.step("open March 16 and edit its 1:00 to 2:00: the grid's number changes", async () => {
    await cell(page, "2026-03-16").click();
    await expect(monday).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to today" })).toBeVisible();
    const row = monday.getByRole("listitem").filter({ hasText: "Kickoff" });
    await row.getByRole("button", { name: "Edit", exact: true }).click();
    const time = row.getByLabel("Time", { exact: true });
    await time.fill("2:00");
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect(cell(page, "2026-03-16")).toHaveAccessibleName(/^2026-03-16: 2:00/);
  });

  await test.step("Back to today opens today again", async () => {
    await page.getByRole("button", { name: "Back to today" }).click();
    await expect(today).toBeVisible();
    await expect(page.getByRole("button", { name: "Back to today" })).toHaveCount(0);
  });

  await test.step("a running timer shows as its own bar with Stop on another day", async () => {
    await today
      .getByRole("region", { name: "Timer" })
      .getByRole("button", { name: /Start timer/ })
      .click();
    await expect(today.getByRole("button", { name: /Stop timer/ })).toBeVisible();
    await cell(page, "2026-03-16").click();
    await expect(monday).toBeVisible();
    await expect(monday.getByRole("region", { name: "Timer running" })).toBeVisible();
  });
});
