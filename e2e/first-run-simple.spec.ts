import { dayPanel, expect, firstClient, signUpByApi, test, trpc } from "./helpers";

/**
 * Month before the first entry (issue 749): only the first question and its one button. The toolbar (filter,
 * Day | Whole month) comes with the first entry. It sets its own widths, so it runs on the desktop project only.
 */
test.beforeEach(({ isPhone }) => {
  test.skip(isPhone, "sets its own 390 and 1440 viewports");
});

const SHOTS = "e2e/report/first-run-simple";
const TODAY = "2026-03-18";

test("a new account sees one question and one button; the tools come with the first entry", async ({ page }) => {
  await signUpByApi(page);
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  const toolbar = page.getByTestId("timesheet-toolbar");

  for (const width of [390, 1440]) {
    await test.step(`${width} wide: the first-client card, no toolbar, no import note`, async () => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto("/dashboard/month");
      await expect(page.getByLabel("Your first client")).toBeVisible();
      await expect(page.getByRole("button", { name: "Add client" })).toBeVisible();
      await expect(toolbar).toHaveCount(0);
      await expect(page.getByRole("note", { name: "Import your history" })).toHaveCount(0);
      await page.screenshot({ path: `${SHOTS}/first-run-${width}-before.png` });
    });
  }

  await test.step("after Add client the Log time form shows and the toolbar stays hidden", async () => {
    await page.getByLabel("Your first client").fill("Acme");
    await page.getByRole("button", { name: "Add client" }).click();
    await expect(dayPanel(page).getByLabel("Time to add")).toBeVisible();
    await expect(toolbar).toHaveCount(0);
  });

  await test.step("the Whole month address still shows the day", async () => {
    await page.goto("/dashboard/month?view=month");
    await expect(dayPanel(page).getByLabel("Time to add")).toBeVisible();
    await expect(toolbar).toHaveCount(0);
  });

  await test.step("after logging 1h the toolbar shows, at both widths", async () => {
    await page.goto("/dashboard/month");
    await dayPanel(page).getByRole("button", { name: "1 hour", exact: true }).click();
    await dayPanel(page)
      .getByRole("button", { name: /^Log time/ })
      .click();
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole("group", { name: "Show" })).toBeVisible(); // the Day | Whole month switch
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await expect(toolbar).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/first-run-${width}-after.png` });
    }
  });

  await test.step("after a reload, and on the previous empty month, the toolbar stays", async () => {
    await page.reload();
    await expect(toolbar).toBeVisible();
    await page.getByRole("button", { name: "Previous month" }).click();
    await expect(toolbar).toBeVisible();
  });
});

test("an account with an entry in another month sees the toolbar on an empty month", async ({ page }) => {
  await signUpByApi(page);
  const c = await trpc<{ id: string }>(page, "clients.create", { name: "Acme" });
  await trpc(page, "project.create", { clientId: c.id, name: "General", hourlyRate: 0 });
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-01-12", minutes: 60, note: "Work" });
  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  await page.goto("/dashboard/month");
  await expect(page.getByTestId("timesheet-toolbar")).toBeVisible();
});
