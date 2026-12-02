import type { Page } from "@playwright/test";

import { expect, gotoClient, menuAction } from "./helpers";

/**
 * Clicks Save in Billing details and waits until the form has closed, so the save is finished and an older
 * "Client updated." toast cannot stand in for this one.
 */
export async function saveBillingDetails(page: Page, client: string) {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("form", { name: `Billing details for ${client}` })).toBeHidden();
  await expect(page.getByText("Client updated.").first()).toBeVisible();
}

/** Saves a client's usual hourly rate in Clients > Billing details and waits for "Client updated.". */
export async function setUsualRate(page: Page, client: string, dollars: string) {
  await gotoClient(page, client);
  await menuAction(page, `More actions for ${client}`, "Billing details");
  await page.getByLabel("Usual rate per hour (optional)").fill(dollars);
  await saveBillingDetails(page, client);
}
