import { FEATURES } from "../src/lib/features";
import { icsFor } from "./calendar-fixture";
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
    // while it waits it is a pale tint (not the full accent); it comes alive once a time is typed
    const background = () => add.evaluate((el) => getComputedStyle(el).backgroundColor);
    const waiting = await background();
    await day.getByRole("button", { name: "1 hour", exact: true }).click();
    await expect(add).toBeEnabled();
    await expect.poll(background).not.toBe(waiting);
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

  await test.step("not connected, the calendar card sits below the day's add form", async () => {
    const calendarY = (await card.boundingBox())?.y ?? 0;
    const addY = (await addCard.boundingBox())?.y ?? 0;
    expect(calendarY).toBeGreaterThan(addY);
  });

  await test.step("once a calendar is connected its card sits right under the add form, before the long day list", async () => {
    await page
      .getByLabel("Choose calendar file")
      .setInputFiles({ name: "work.ics", mimeType: "text/calendar", buffer: Buffer.from(await icsFor(page)) });
    await expect(card.getByText("Offline Co planning")).toBeVisible();
    // Positions on the whole page (the boxes are relative to the screen, which may have scrolled).
    const top = async (el: typeof card) => el.evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
    const calendarY = await top(card);
    const addY = await top(addCard);
    expect(calendarY).toBeGreaterThan(addY); // below the add form, never above it
    expect(calendarY - addY).toBeLessThan(1500); // and close to it: the calendar is not pushed to the foot of the page
  });
});
