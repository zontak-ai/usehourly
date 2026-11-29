import { expect, logTimeWithToken, signUpReady, test, today, trpc } from "./helpers";

/**
 * An entry shows who logged it: only an entry an assistant logged through an access token carries "by <token name>"
 * (Today and Week). Desktop and phone.
 */
test("only the entry an access token logged shows 'by Claude', on Today and on Week", async ({ page }) => {
  await signUpReady(page);
  const made = await trpc<{ token: string }>(page, "account.createApiToken", {
    name: "Claude",
    access: "write",
    expires: "never",
  });

  await page.goto("/dashboard/today");
  await page.getByLabel("Time to add").fill("1:00");
  await page.getByRole("button", { name: /^Log time/ }).click();
  await expect(page.getByRole("region", { name: "Today's entries" }).getByRole("listitem")).toHaveCount(1);

  await logTimeWithToken(page, { token: made.token, project: "Shared Co / General", date: today(), minutes: 30 });

  await test.step("Today: two rows, the label only on the agent's", async () => {
    await page.reload();
    const rows = page.getByRole("region", { name: "Today's entries" }).getByRole("listitem");
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "by Claude" })).toHaveCount(1);
    await expect(rows.filter({ hasNotText: "by " })).toHaveCount(1);
  });

  await test.step("Week: the day panel shows it on the agent's row only", async () => {
    await page.goto("/dashboard/week");
    await expect(page.getByText("by Claude", { exact: true })).toHaveCount(1);
    await expect(page.getByText(/^by /)).toHaveCount(1);
  });
});
