import { addDays } from "../src/lib/dates";
import { dayPanel, expect, monthCell, startFreshAccount, test, today } from "./helpers";

/*
 * Walking between days on Month's day panel (issue 687; this was Today's arrows, day calendar and "No time:" buttons):
 * a grid day opens in the panel, ‹ › walk one day, "Back to today" returns, and missed working days are dashed in the
 * grid. Today stays out of the address, so it follows the clock (issue 686).
 */
test("Month: grid days, the arrows and Back to today all open the right day", async ({ page }) => {
  await startFreshAccount(page);
  const now = today();
  const weekAgo = addDays(now, -7);

  await test.step("today is open by default, with no Back to today", async () => {
    await page.goto("/dashboard/month");
    await expect(monthCell(page, now)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Back to today" })).toHaveCount(0);
  });

  await test.step("time a week ago: that day holds it, and the weekdays after it are marked 'no hours'", async () => {
    await page.goto(`/dashboard/month?date=${weekAgo}`);
    await dayPanel(page).getByLabel("Time to add").fill("1");
    await dayPanel(page)
      .getByRole("button", { name: /^Log time/ })
      .click();
    await expect(monthCell(page, weekAgo)).toHaveAccessibleName(new RegExp(`^${weekAgo}: 1:00`));
    // Between a week ago and today there are always at least four weekdays with no time.
    const noHours = page.getByRole("button", { name: /, no hours/ });
    expect(await noHours.count()).toBeGreaterThanOrEqual(4);
  });

  await test.step("a grid day opens in the panel; Back to today returns to a plain address", async () => {
    const missed = page.getByRole("button", { name: /, no hours/ }).first();
    const date = ((await missed.getAttribute("aria-label")) ?? "").slice(0, 10);
    await missed.click();
    await expect(monthCell(page, date)).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(new RegExp(`date=${date}`));
    await page.getByRole("button", { name: "Back to today" }).click();
    await expect(monthCell(page, now)).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/\/dashboard\/month$/);
  });

  await test.step("‹ › walk one day at a time, and stepping back onto today clears the address", async () => {
    await dayPanel(page).getByRole("button", { name: "Previous day" }).click();
    await expect(page).toHaveURL(new RegExp(`date=${addDays(now, -1)}$`));
    await expect(monthCell(page, addDays(now, -1))).toHaveAttribute("aria-pressed", "true");
    await dayPanel(page).getByRole("button", { name: "Next day" }).click();
    await expect(page).toHaveURL(/\/dashboard\/month$/);
    await expect(monthCell(page, now)).toHaveAttribute("aria-pressed", "true");
  });
});
