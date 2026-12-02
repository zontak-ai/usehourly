import type { Page } from "@playwright/test";

import { expect, gotoClient, menuAction } from "./helpers";

/** Saves a client's usual hourly rate in Clients > Billing details and waits for "Client updated.". */
export async function setUsualRate(page: Page, client: string, dollars: string) {
  await gotoClient(page, client);
  await menuAction(page, `More actions for ${client}`, "Billing details");
  await page.getByLabel("Usual rate per hour (optional)").fill(dollars);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Client updated.")).toBeVisible();
}
