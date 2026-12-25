import { FEATURES } from "../src/lib/features";
import { importCalendarFile } from "./calendar-fixture";
import { dayPanel, expect, monthCell, startFreshAccount, test, today } from "./helpers";

test("Month's day panel is simple: three time chips, a calm disabled Log time, one timer strip", async ({ page }) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/month");
  const day = dayPanel(page);

  await test.step("three quick times and no total yet", async () => {
    for (const name of ["30 min", "1 hour", "2 hours"]) {
      await expect(day.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect(day.getByRole("button", { name: "15 min", exact: true })).toHaveCount(0);
    await expect(day.getByRole("button", { name: "4 hours", exact: true })).toHaveCount(0);
    await expect(day.getByText("No entries yet")).toBeVisible();
    await expect(day.getByText("Total", { exact: true })).toHaveCount(0);
  });

  await test.step("until a time is typed Log time is quiet and a line says what to do", async () => {
    const add = day.getByRole("button", { name: /^Log time/ });
    await expect(add).toBeDisabled();
    await expect(day.getByText("Type a time or tap one (tap again to add more), then add it.")).toBeVisible();
    // while it waits it keeps its accent colour (never grey) and is only softer; it comes alive once a time is typed
    const background = () => add.evaluate((el) => getComputedStyle(el).backgroundColor);
    const opacity = () => add.evaluate((el) => Number(getComputedStyle(el).opacity));
    const waiting = await background();
    expect(await opacity()).toBeLessThan(1);
    await day.getByRole("button", { name: "1 hour", exact: true }).click();
    await expect(add).toBeEnabled();
    await expect.poll(opacity).toBe(1);
    expect(await background()).toBe(waiting);
    await add.click();
    await expect(day.getByText("1 entry")).toBeVisible();
    await expect(monthCell(page, today())).toHaveAccessibleName(new RegExp(`^${today()}: 1:00`));
  });

  await test.step("the timer is one small strip in the form, not a rival button", async () => {
    const start = day.getByRole("region", { name: "Timer" }).getByRole("button", { name: /Start\s+timer/ });
    await expect(start).toBeVisible();
    const box = await start.boundingBox();
    expect(box?.height ?? 99).toBeLessThan(100); // a small button, not a big bar
    await expect(page.getByRole("button", { name: /Start\s+timer/ })).toHaveCount(1); // one timer
  });
});

// The calendar suggestions sit in Month's day panel, under the day's card (issue 676).
test("Month's calendar card sits below the add form", async ({ page }) => {
  await startFreshAccount(page);
  const card = page.getByRole("region", { name: "From your calendar" });
  const addCard = dayPanel(page).getByRole("button", { name: /^Log time/ });

  if (!FEATURES.calendar) {
    // The calendar import is hidden in this release (src/lib/features.ts): Month offers none.
    await expect(card).toHaveCount(0);
    await expect(page.getByText("Turn meetings into time entries")).toHaveCount(0);
    return;
  }

  await test.step("not connected, Month has no calendar region and no offer", async () => {
    await expect(card).toHaveCount(0);
    await expect(page.getByText("Turn meetings into time entries")).toHaveCount(0);
  });

  await test.step("once a calendar is connected its card sits right under the add form, before the long day list", async () => {
    await importCalendarFile(page);
    await page.goto("/dashboard/month");
    await expect(card.getByText("Offline Co planning")).toBeVisible();
    // Positions on the whole page (the boxes are relative to the screen, which may have scrolled).
    const top = async (el: typeof card) => el.evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
    const calendarY = await top(card);
    const addY = await top(addCard);
    expect(calendarY).toBeGreaterThan(addY); // below the add form, never above it
    expect(calendarY - addY).toBeLessThan(1500); // and close to it: the calendar is not pushed to the foot of the page
  });
});
