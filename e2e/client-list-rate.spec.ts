import { saveBillingDetails, setUsualRate } from "./client-rate-steps";
import { expect, menuAction, startFreshAccount, test } from "./helpers";

/** A client's usual rate is saved in Billing details, shown again on reopening, and removed by a blank box. */
test("a client's usual rate is saved, shown again and removed by clearing the box", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const rate = () => page.getByLabel("Usual rate per hour (optional)");

  await setUsualRate(page, "Acme", "150");

  await menuAction(page, "More actions for Acme", "Billing details");
  await expect(rate()).toHaveValue("150");
  await rate().fill("");
  await saveBillingDetails(page, "Acme");

  await menuAction(page, "More actions for Acme", "Billing details");
  await expect(rate()).toHaveValue("");
});
