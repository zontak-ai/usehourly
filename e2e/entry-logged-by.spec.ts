import { dayEntries, expect, logTimeWithToken, openAllEntries, signUpReady, test, today, trpc } from "./helpers";

/**
 * An entry shows who logged it: only an entry an assistant logged through an access token carries "by <token name>"
 * (in Month's day and in its Whole month list). Desktop and phone.
 */
test("only the entry an access token logged shows 'by Claude', in the day and in the month's list", async ({
  page,
}) => {
  await signUpReady(page);
  const made = await trpc<{ token: string }>(page, "account.createApiToken", {
    name: "Claude",
    access: "write",
    expires: "never",
  });

  await page.goto("/dashboard/month");
  await page.getByLabel("Time to add").fill("1:00");
  await page.getByRole("button", { name: /^Log time/ }).click();
  await expect(dayEntries(page)).toHaveCount(1);

  await logTimeWithToken(page, { token: made.token, project: "Shared Co / General", date: today(), minutes: 30 });

  await test.step("the day: two rows, the label only on the agent's", async () => {
    await page.reload();
    const rows = dayEntries(page);
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: "by Claude" })).toHaveCount(1);
    await expect(rows.filter({ hasNotText: "by " })).toHaveCount(1);
  });

  await test.step("Whole month: the list shows it on the agent's row only", async () => {
    await openAllEntries(page);
    const list = page.getByRole("region", { name: "All entries this month" });
    await expect(list.getByText("by Claude", { exact: true })).toHaveCount(1);
    await expect(list.getByText(/^by /)).toHaveCount(1);
  });
});
