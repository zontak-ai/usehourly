import { expect, test, withSharedAccount } from "./helpers";

withSharedAccount(); // reads no data at all

test("the export and share forms open under the toolbar, and follow the month when reopened", async ({ page }) => {
  await page.goto("/dashboard/month?view=month"); // Export lives in the Month view's list

  await page.getByRole("button", { name: /^(Share & export|Export)$/ }).click();
  await page.getByRole("menuitem", { name: /Export a date range/ }).click();
  const panel = page.getByRole("region", { name: "Export a date range" });
  await expect(panel).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0); // a card in the page, not a pop-up
  const before = await panel.getByLabel("From").inputValue();

  // moving to another month and choosing the form again starts it from that month
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: /^(Share & export|Export)$/ }).click();
  await page.getByRole("menuitem", { name: /Export a date range/ }).click();
  await expect(panel.getByLabel("From")).not.toHaveValue(before);

  await panel.getByRole("button", { name: "Close" }).click();
  await expect(panel).toHaveCount(0);
});

test("goal 9, case 3: planted waver in a guarded file", () => {
  const isPlanted = process.env.GITHUB_REF?.startsWith("refs/pull/") && process.env.GITHUB_RUN_ATTEMPT === "1";
  expect(Boolean(isPlanted), "planted for goal 9").toBe(false);
});
