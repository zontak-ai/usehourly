import type { Page } from "@playwright/test";

import { expect, signUpByApi, test, trpc } from "./helpers";

/**
 * Month's "Whole month" list (it replaced Week's folded "All N entries this week" row, issue 676): it holds the entries
 * of every day, stays open after a reload, and Day returns to the same day. September 2026 is used, so the dates never
 * depend on today.
 */

/** A new account with one project, and an entry per item of `days` (its date, in the week above). */
async function seed(page: Page, days: string[]) {
  await signUpByApi(page);
  const client = await trpc<{ id: string }>(page, "clients.create", { name: "Acme" });
  const project = await trpc<{ id: string }>(page, "project.create", {
    clientId: client.id,
    name: "General",
    hourlyRate: 0,
  });
  for (const [i, date] of days.entries()) {
    await trpc(page, "entry.create", { projectId: project.id, date, minutes: 30, note: `Note ${i + 1}` });
  }
}

test("Month: the Whole month list holds every day's entries and stays open after a reload", async ({ page }) => {
  await seed(page, ["2026-09-08", "2026-09-10"]);
  await page.goto("/dashboard/month?month=2026-09&date=2026-09-08");
  await expect(page.getByRole("region", { name: "All entries this month" })).toHaveCount(0); // Day shows first
  await page.getByRole("button", { name: "Whole month", exact: true }).click();
  const monthList = page.getByRole("region", { name: "All entries this month" });
  await expect(monthList.getByText("Note 1")).toBeVisible();
  await expect(monthList.getByText("Note 2")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "All entries this month" })).toBeVisible();
  await page.getByRole("button", { name: "Day", exact: true }).click();
  await expect(page.getByRole("region", { name: "Tuesday, September 8", exact: true })).toBeVisible(); // the same day
});
