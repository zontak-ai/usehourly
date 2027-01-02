import type { Page } from "@playwright/test";

import { expect, monthCell, setTheme, startFreshAccount, test, trpc } from "./helpers";

/**
 * Month: the progress bar for the month's hours against a goal learned from the account's own days. March 2026 is
 * used, so the dates never depend on today; only the current-month check uses today.
 */
const MARCH = "/dashboard/month?month=2026-03";

/**
 * A fresh account with 3:00 on March 30 and 1:30 on March 31, plus 2:00 on April 1: that day shows in March's grid
 * (it ends Sunday April 5) but is not March's time, so the bar must leave it out. Returns a way to add more time.
 */
async function seed(page: Page) {
  await startFreshAccount(page, "Acme");
  const res = await page.request.get("/api/trpc/clients.list");
  const clients = ((await res.json()) as { result: { data: { projects: { id: string }[] }[] } }).result.data;
  const projectId = clients[0].projects[0].id;
  const add = (date: string, minutes: number) => trpc(page, "entry.create", { projectId, date, minutes, note: "Work" });
  await add("2026-03-30", 180);
  await add("2026-03-31", 90);
  await add("2026-04-01", 120);
  return add;
}

const bar = (page: Page, name: string) => page.getByRole("progressbar", { name });
const MARCH_BAR = "Hours in March 2026";

test("the words and the bar follow the logged time, and the goal is learned from the days", async ({ page }) => {
  const add = await seed(page);
  await page.goto(MARCH);

  await test.step("a new account has 8 hour days; a past month has no pace tick", async () => {
    await expect(page.getByText("4 h 30 of 176 h (your usual month) · 3%")).toBeVisible();
    await expect(bar(page, MARCH_BAR)).toHaveAttribute("aria-valuenow", "3");
    await expect(bar(page, MARCH_BAR)).toHaveAttribute("aria-valuetext", "4 h 30 of 176 h (your usual month) · 3%");
    await expect(page.getByTestId("month-pace-tick")).toHaveCount(0);
  });

  await test.step("logging time through the day panel moves both without a reload", async () => {
    await page.goto(`${MARCH}&date=2026-03-02`);
    const card = page.getByRole("region", { name: "Monday, March 2", exact: true });
    await card.getByLabel("Time to add").fill("4");
    await card.getByLabel("Description").fill("Delta work");
    await card.getByRole("button", { name: /^Log time/ }).click();
    await expect(page.getByText("8 h 30 of 176 h (your usual month) · 5%")).toBeVisible();
    await expect(bar(page, MARCH_BAR)).toHaveAttribute("aria-valuenow", "5");
  });

  await test.step("after a reload the usual day is learned from five days (4 h)", async () => {
    await add("2026-03-03", 360);
    await add("2026-03-04", 360);
    await page.goto(MARCH);
    await expect(page.getByText("20 h 30 of 88 h (your usual month) · 23%")).toBeVisible();
    await expect(bar(page, MARCH_BAR)).toHaveAttribute("aria-valuenow", "23");
  });

  await test.step("the bar's fill follows the theme: ocean blue in light, honey in dark", async () => {
    const fill = bar(page, MARCH_BAR).locator("> *").first();
    await setTheme(page, "light");
    await expect(fill).toHaveCSS("background-color", "rgb(37, 99, 201)");
    await setTheme(page, "dark");
    await expect(fill).toHaveCSS("background-color", "rgb(235, 192, 106)");
  });
});

test("this month shows the pace tick, and the bar is 6 px on a phone and 8 px on a desktop", async ({
  page,
  isPhone,
}) => {
  await seed(page);
  await page.goto(MARCH);
  await page.getByRole("button", { name: "This month" }).click();
  const current = bar(page, "Hours this month");
  await expect(current).toBeVisible();
  await expect(page.getByTestId("month-pace-tick")).toBeVisible();
  const box = await current.boundingBox();
  expect(box?.height).toBe(isPhone ? 6 : 8);
});

test("a day in the calendar names the project its time went to", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const res = await page.request.get("/api/trpc/clients.list");
  const clients = ((await res.json()) as { result: { data: { id: string }[] } }).result.data;
  // The calendar also has a "Next month" button: the day is found by its date, not by the project's name (#1241).
  const name = "next";
  const project = await trpc<{ id: string }>(page, "project.create", { clientId: clients[0].id, name, hourlyRate: 0 });
  await trpc(page, "entry.create", { projectId: project.id, date: "2026-03-02", minutes: 60, note: "Work" });
  await page.goto(MARCH);
  await expect(monthCell(page, "2026-03-02")).toHaveAccessibleName(`2026-03-02: 1:00, ${name}`);
});
