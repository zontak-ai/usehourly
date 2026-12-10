import type { Page } from "@playwright/test";

import { expect, shownMonth, signUpReady, test } from "./helpers";

// Issue 449 (moved to Month by issue 686): a tab left open overnight kept yesterday as "Today", so morning time was saved on the day before. The page
// clock is faked (page.clock) and the dates are fixed here on purpose: today() from e2e/today.ts reads Node's real clock,
// not the page's. Cookies and server time stay real; the server only checks that an entry's date is a real date.
const MONDAY_23 = new Date(2026, 2, 16, 23, 0);
const TUESDAY_09 = new Date(2026, 2, 17, 9, 0);
const AUGUST_31_23 = new Date(2026, 7, 31, 23, 0);
const PAST_MIDNIGHT = "01:01:00"; // an hour and a minute: past the app's midnight timeout (midnight + 1 s)

const panel = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const cell = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^${date}: `) });

async function logOneHour(day: ReturnType<typeof panel>) {
  await day.getByRole("button", { name: "1 hour", exact: true }).click();
  await day.getByRole("button", { name: /^Log time/ }).click();
}

test("Month's day panel moves to the new date when the tab is shown again the next morning, and time lands on it", async ({
  page,
}) => {
  await signUpReady(page);
  await page.clock.install({ time: MONDAY_23 });
  await page.goto("/dashboard/month");

  await test.step("Monday 23:00: the panel shows Monday 16 March, and an hour goes in", async () => {
    const monday = panel(page, "Monday, March 16");
    await expect(monday).toBeVisible();
    await logOneHour(monday);
    await expect(cell(page, "2026-03-16")).toHaveAccessibleName(/^2026-03-16: 1:00/);
  });

  await test.step("Tuesday 09:00, the tab is shown again: the panel shows Tuesday 17 March", async () => {
    await page.clock.setSystemTime(TUESDAY_09); // the laptop slept: the clock moved on, no timer ran
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const tuesday = panel(page, "Tuesday, March 17");
    await expect(tuesday).toBeVisible();
    await expect(tuesday.getByText("No entries yet")).toBeVisible();
    await logOneHour(tuesday);
    await expect(cell(page, "2026-03-17")).toHaveAccessibleName(/^2026-03-17: 1:00/);
    await expect(cell(page, "2026-03-16")).toHaveAccessibleName(/^2026-03-16: 1:00/); // each day holds its own hour
  });
});

test("a picked past day stays after midnight, and Back to today opens the new day", async ({ page }) => {
  await signUpReady(page);
  await page.clock.install({ time: TUESDAY_09 });
  await page.goto("/dashboard/month");
  await cell(page, "2026-03-16").click();
  await expect(panel(page, "Monday, March 16")).toBeVisible();

  await page.clock.setSystemTime(new Date(2026, 2, 18, 9, 0));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(markedToday(page)).toHaveAttribute("aria-label", /^2026-03-18:/);
  await expect(panel(page, "Monday, March 16")).toBeVisible(); // the day picked stays
  await page.getByRole("button", { name: "Back to today" }).click();
  await expect(panel(page, "Wednesday, March 18")).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard\/month$/); // today is not written in the address, so it follows the clock
});

test("today opened from the grid still follows the clock at midnight", async ({ page }) => {
  await signUpReady(page);
  await page.clock.install({ time: new Date(2026, 2, 17, 23, 0) });
  await page.goto("/dashboard/month");
  await cell(page, "2026-03-16").click();
  await cell(page, "2026-03-17").click(); // today, picked by hand
  await expect(panel(page, "Tuesday, March 17")).toBeVisible();

  await page.clock.runFor(PAST_MIDNIGHT); // a tab that stays open and awake: the midnight timeout fires
  await expect(panel(page, "Wednesday, March 18")).toBeVisible();
});

const markedToday = (page: Page) => page.locator('[aria-current="date"]').locator("visible=true");

test("Month with no month in the address moves to September at midnight on 31 August", async ({ page }) => {
  await signUpReady(page);
  await page.clock.install({ time: AUGUST_31_23 });
  await page.goto("/dashboard/month");
  await expect(shownMonth(page)).toHaveText("August 2026");
  await expect(markedToday(page)).toHaveCount(1);
  await expect(markedToday(page)).toHaveAttribute("aria-label", /^2026-08-31:/);

  await page.clock.runFor(PAST_MIDNIGHT);
  await expect(shownMonth(page)).toHaveText("September 2026");
  await expect(markedToday(page)).toHaveCount(1);
  await expect(markedToday(page)).toHaveAttribute("aria-label", /^2026-09-01:/);
  await expect(panel(page, "Tuesday, September 1")).toBeVisible();
});

test("Month with a month in the address stays on it after midnight", async ({ page }) => {
  await signUpReady(page);
  await page.clock.install({ time: AUGUST_31_23 });
  await page.goto("/dashboard/month?month=2026-08");
  await expect(shownMonth(page)).toHaveText("August 2026");

  await page.clock.runFor(PAST_MIDNIGHT);
  // 1 September is in August's grid (the last week runs to Sunday 6 September): it is marked today, the month stays.
  await expect(markedToday(page)).toHaveAttribute("aria-label", /^2026-09-01:/);
  await expect(shownMonth(page)).toHaveText("August 2026");
});
