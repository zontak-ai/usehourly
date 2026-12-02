import { expect, gotoClient, menuAction, startFreshAccount, test } from "./helpers";

/** A client's usual rate is saved in Billing details, shown again on reopening, and removed by a blank box. */
test("a client's usual rate is saved, shown again and removed by clearing the box", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await gotoClient(page, "Acme");
  const rate = () => page.getByLabel("Usual rate per hour (optional)");
  const save = async () => {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Client updated.")).toBeVisible();
  };

  await menuAction(page, "More actions for Acme", "Billing details");
  await rate().fill("150");
  await save();

  await menuAction(page, "More actions for Acme", "Billing details");
  await expect(rate()).toHaveValue("150");
  await rate().fill("");
  await save();

  await menuAction(page, "More actions for Acme", "Billing details");
  await expect(rate()).toHaveValue("");
});
