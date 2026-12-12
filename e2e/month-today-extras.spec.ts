import { addDays } from "../src/lib/dates";
import { FEATURES } from "../src/lib/features";
import { dayPanel, expect, firstClient, signUpByApi, test, trpc } from "./helpers";

/**
 * What the Today page held, now on Month's day panel (issue 676): the first-client question for a new account, the
 * one-time "first client" line, the import hint, the row's "+ Add note", the nudge about a missed day and
 * no calendar offer (it lives under Account > Your data). The clock is pinned to Wednesday, March 18, 2026.
 */
const TODAY = "2026-03-18";

test("a new account answers the first-client question on Month, then logs time with Today's helpers around it", async ({
  page,
}) => {
  await signUpByApi(page);
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  await page.goto("/dashboard/month");

  await test.step("no project yet: the import hint and the first-client question", async () => {
    if (FEATURES.importTime) {
      await expect(page.getByRole("note", { name: "Import your history" })).toContainText("Coming from Toggl");
    }
    await page.getByLabel("Your first client").fill("Northwind Bakery");
    await page.getByRole("button", { name: "Add client" }).click();
    await expect(dayPanel(page).getByLabel("Time to add")).toBeVisible();
    await expect(dayPanel(page)).toContainText("Northwind Bakery is your first client");
  });

  await test.step("an hour with no note: the first-client line goes and the row offers + Add note", async () => {
    await dayPanel(page).getByRole("button", { name: "1 hour", exact: true }).click();
    await dayPanel(page)
      .getByRole("button", { name: /^Log time/ })
      .click();
    await expect(dayPanel(page)).not.toContainText("is your first client");
    await expect(dayPanel(page).getByLabel("Entries with no note")).toHaveCount(0);
    await expect(dayPanel(page).getByRole("button", { name: /^Add a note to / })).toBeVisible();
  });

  if (FEATURES.calendar) {
    await test.step("the day panel offers no calendar", async () => {
      await expect(dayPanel(page).getByText("Turn meetings into time entries")).toHaveCount(0);
    });
  }
});

test("time logged a while ago brings the missed-day nudge, and Add it now opens that day", async ({ page }) => {
  await signUpByApi(page);
  await trpc(page, "clients.create", { name: "Acme" }).then(async (c) => {
    await trpc(page, "project.create", { clientId: (c as { id: string }).id, name: "General", hourlyRate: 0 });
  });
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: addDays(TODAY, -6), minutes: 60, note: "Work" });
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  await page.goto("/dashboard/month");
  const nudge = dayPanel(page).getByText(/^Nothing logged on Tuesday/);
  await expect(nudge).toBeVisible();
  await dayPanel(page).getByRole("button", { name: "Add it now" }).click();
  await expect(dayPanel(page)).toHaveAccessibleName("Tuesday, March 17");
  await expect(page.getByRole("button", { name: "Back to today" })).toBeVisible();
});
