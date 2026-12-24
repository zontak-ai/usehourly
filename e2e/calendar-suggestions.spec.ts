import { FEATURES } from "../src/lib/features";
import { calendarFileInput, importCalendarFile } from "./calendar-fixture";
import { dayEntries, dayPanel, expect, startFreshAccount, test } from "./helpers";

test.skip(!FEATURES.calendar, "The calendar import is hidden in this release (src/lib/features.ts)");

/**
 * A calendar file connected under Account > Your data shows that day's meetings as one-tap suggestions on Month. The
 * file is read in the browser; nothing is added until Add is pressed.
 */
test("a calendar file connected under Your data turns the day's meetings into one-tap suggestions on Month", async ({
  page,
}) => {
  await startFreshAccount(page);
  const card = page.getByRole("region", { name: "From your calendar" });
  const offer = page.getByRole("region", { name: "Turn meetings into time entries" });

  await test.step("before a calendar is connected, Month offers nothing", async () => {
    await expect(card).toHaveCount(0);
    await expect(page.getByText("Turn meetings into time entries")).toHaveCount(0);
    await expect(page.getByLabel("Choose calendar file")).toHaveCount(0);
    await expect(calendarFileInput(page)).toHaveCount(0);
  });

  await test.step("Your data offers the ways to connect, all as outline buttons", async () => {
    await page.goto("/dashboard/account#data");
    await expect(offer.getByRole("button", { name: "Add a calendar file" })).toBeVisible();
    await expect(offer.getByRole("button", { name: "Use a private address" })).toBeVisible();
    const buttons = await offer.getByRole("button").all();
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    for (const button of buttons) await expect(button).toHaveAttribute("data-variant", "outline");
  });

  await test.step("a file that is not a calendar is refused in plain words and nothing is kept", async () => {
    await calendarFileInput(offer).setInputFiles({
      name: "notes.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from("just some words"),
    });
    await expect(page.getByText(/doesn't look like a calendar file/)).toBeVisible();
    await expect(offer.getByRole("button", { name: "Add a calendar file" })).toBeVisible();
  });

  await test.step("a real file is read and Your data says which calendar is connected", async () => {
    await importCalendarFile(page);
    await expect(offer).toContainText("work.ics, read");
    // exact: the card's help link, "Help: Time entries from your calendar", also contains "Time".
    await expect(offer.getByRole("link", { name: "Time", exact: true })).toHaveAttribute("href", "/dashboard/month");
    await expect(offer.getByRole("button", { name: "Remove calendar" })).toBeVisible();
  });

  await test.step("Your data with the calendar connected, at 390 and 1440 wide", async () => {
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await offer.scrollIntoViewIfNeeded();
      await test.info().attach(`your-data-calendar-${width}.png`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
  });

  await test.step("on Month the day's meetings show; free, cancelled and untitled-by-rule events are left out", async () => {
    await page.goto("/dashboard/month");
    await expect(card.getByText("Offline Co planning")).toBeVisible();
    await expect(card.getByText(/10:00.*0:45/)).toBeVisible();
    await expect(card.getByText("Dentist")).toBeVisible();
    await expect(card.getByText("Focus time")).toHaveCount(0);
    await expect(card.getByText("Cancelled call")).toHaveCount(0);
  });

  await test.step("the meeting that names the client has its project chosen; the other asks, and cannot be added yet", async () => {
    const planning = card.getByRole("listitem").filter({ hasText: "Offline Co planning" });
    const dentist = card.getByRole("listitem").filter({ hasText: "Dentist" });
    await expect(planning.getByRole("combobox")).toHaveValue(/.+/);
    await expect(planning.getByRole("button", { name: "Add" })).toBeEnabled();
    await expect(dentist.getByRole("combobox")).toHaveValue("");
    await expect(dentist.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  await test.step("nothing was logged by importing", async () => {
    await expect(dayEntries(page)).toHaveCount(0);
  });

  await test.step("Add logs it with the meeting's title and length, and it leaves the list", async () => {
    await card
      .getByRole("listitem")
      .filter({ hasText: "Offline Co planning" })
      .getByRole("button", { name: "Add" })
      .click();
    const today = dayPanel(page);
    await expect(today.getByText("Offline Co planning")).toBeVisible();
    await expect(today.getByText("0:45").first()).toBeVisible();
    await expect(card.getByText("Offline Co planning")).toHaveCount(0);
  });

  await test.step("Skip hides a meeting for good, even after a reload", async () => {
    await card.getByRole("button", { name: "Skip Dentist" }).click();
    await expect(card.getByText("No meetings to log for this day.")).toBeVisible();
    await page.reload();
    await expect(card.getByText("Dentist")).toHaveCount(0);
    await expect(card.getByText("No meetings to log for this day.")).toBeVisible(); // the calendar is still there
  });

  await test.step("Remove calendar leaves no calendar card on Month, and Your data offers a file again", async () => {
    await card.getByRole("button", { name: "Remove calendar" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(card).toHaveCount(0);
    await page.goto("/dashboard/account#data");
    await expect(offer.getByRole("button", { name: "Add a calendar file" })).toBeVisible();
  });
});
