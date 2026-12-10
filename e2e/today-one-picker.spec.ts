import { addProjects, dayPanel, expect, pastTimerLock, startFreshAccount, test } from "./helpers";

/**
 * One project picker (issue 218, on Month's day panel since issue 687): the timer has no chooser of its own. It starts on
 * the project picked in the Log time form, runs at the top of that form, and the time it saves is on that project.
 */
test("the timer starts on the project picked in Log time and runs inside the same form", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await addProjects(page, ["Design"]);
  await page.goto("/dashboard/month");
  const day = dayPanel(page);
  await expect(day.getByRole("radio", { name: /Design/ })).toBeVisible();

  await test.step("one picker: no separate timer project control", async () => {
    await expect(page.getByLabel("Timer project")).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /Timer project/ })).toHaveCount(0);
  });

  await test.step("pick the second project, then start: the line names it", async () => {
    await day.getByRole("radio", { name: /Design/ }).click();
    await expect(day.getByRole("radio", { name: /Design/ })).toHaveAttribute("aria-checked", "true");
    const line = day.getByRole("region", { name: "Timer" });
    await expect(line).toContainText("Design"); // "Acme / Design" on a wide screen, the project alone on a phone
    await expect(line).not.toContainText("General");
    await line.getByRole("button", { name: "Start timer" }).click();
  });

  const strip = day.getByRole("region", { name: "Timer" });
  await test.step("the running strip names project B and sits above the time box", async () => {
    await expect(strip.getByRole("button", { name: "Stop timer" })).toBeVisible();
    await expect(strip).toContainText("Design");
    await expect(strip).not.toContainText("General");
    await expect(strip.getByRole("button", { name: "Stop timer" })).toHaveAttribute(
      "title",
      "Stop the timer on Design",
    );
    const stripY = (await strip.boundingBox())?.y ?? 999;
    const timeY = (await day.getByLabel("Time to add").boundingBox())?.y ?? 0;
    expect(stripY).toBeLessThan(timeY); // above the form
    await expect(page.getByRole("region", { name: "Timer" })).toHaveCount(1); // one timer on the page
  });

  await test.step("stop: the saved entry is on project B", async () => {
    await pastTimerLock(page);
    await strip.getByRole("button", { name: "Stop timer" }).click();
    await expect(strip.getByRole("group", { name: /Saved time/ })).toBeVisible();
    await expect(strip).toContainText(/Saved 0:01 · Design/);
    const entries = day.getByRole("list").first();
    await expect(entries).toContainText("Design");
    await expect(entries).not.toContainText("General");
  });
});
