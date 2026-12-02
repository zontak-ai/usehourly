import type { Locator, Page, Request } from "@playwright/test";

import { setUsualRate } from "./client-rate-steps";
import { expect, makeInvoice, openInvoice, seedFirstDay, seen, test } from "./helpers";
import { readFile } from "node:fs/promises";

/**
 * Credits on the New invoice screen (credits 1/4, screens): a credit line and a "Free hours, on us" line come off the
 * invoice before tax, show in the preview, the review step and the saved invoice, and go to the server as typed.
 * Mockup: docs/design/invoice-credits.html. Acme Studio, General at $60/h, 2 h today: $120.00. No tax (the switch is
 * off), so no point here needs one.
 */

const MINUS = "−";
const REASON = "counted too high on one day";

const row = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("row", { name });
const total = (scope: Page | Locator) => row(scope, /^Total/);
const previewButton = (page: Page) => page.getByRole("button", { name: "Preview invoice" });

async function openNewInvoice(page: Page) {
  const { projectId } = await seedFirstDay(page, { rate: 6000, minutes: [120] });
  await page.goto("/dashboard/invoices/new");
  await expect(seen(page, "$120.00")).toBeVisible();
  return projectId;
}

async function addCredit(page: Page, amount: string, reason = REASON) {
  await page.getByRole("button", { name: "+ Add a credit" }).click();
  await page.getByLabel("Credit amount").fill(amount);
  await page.getByLabel("Reason").fill(reason);
}

/** What the browser asked invoice.preview for: the first call of the batch, as plain JSON. */
function previewInput(req: Request) {
  const input = JSON.parse(new URL(req.url()).searchParams.get("input") ?? "{}") as Record<string, unknown>;
  return (input["0"] ?? input) as { credits: unknown[] };
}

test("a credit and free hours come off the invoice, show on every screen and are sent as typed", async ({ page }) => {
  const projectId = await openNewInvoice(page);

  await addCredit(page, "20");
  await expect(row(page, REASON)).toContainText(`${MINUS}$20.00`);
  await expect(total(page)).toContainText("$100.00");

  await page.getByRole("button", { name: "+ Add free hours" }).click();
  await page.getByLabel("Free hours", { exact: true }).fill("0.5");
  await expect(row(page, "Free hours, on us")).toContainText(`${MINUS}$30.00`);
  await expect(total(page)).toContainText("$70.00");
  // One project line: no Project select. One free-hours row: its add button is gone.
  await expect(page.getByLabel("Project", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "+ Add free hours" })).toHaveCount(0);

  const asked = page.waitForRequest((r) => r.url().includes("/api/trpc/invoice.preview"));
  await previewButton(page).click();
  expect((await asked).method()).toBe("GET");
  expect(previewInput(await asked).credits).toEqual([
    { kind: "credit", projectId, reason: REASON, amountCents: 2000 },
    { kind: "freeHours", projectId, reason: "Free hours, on us", minutes: 30 },
  ]);

  await expect(page.getByRole("heading", { name: "Check your invoice" })).toBeVisible();
  await expect(row(page, REASON)).toContainText(`${MINUS}$20.00`);
  await expect(row(page, "Free hours, on us")).toContainText(`${MINUS}$30.00`);

  await page.getByRole("button", { name: "Back to edit" }).click();
  await expect(page.getByLabel("Credit amount")).toHaveValue("20");
  await expect(page.getByLabel("Reason")).toHaveValue(REASON);
  await expect(page.getByLabel("Free hours", { exact: true })).toHaveValue("0.5");

  await makeInvoice(page);
  await expect(page).toHaveURL(/\/dashboard\/invoices$/);
  const { detail } = await openInvoice(page);
  await expect(row(detail, REASON)).toContainText(`${MINUS}$20.00`);
  await expect(row(detail, "Free hours, on us")).toContainText(`${MINUS}$30.00`);
  await expect(total(detail)).toContainText("$70.00");
});

test("a usual rate above the billed rate shows struck on the PDF with the exact savings line", async ({ page }) => {
  await seedFirstDay(page, { rate: 6000, minutes: [120] });
  await setUsualRate(page, "Acme Studio", "80");
  await page.goto("/dashboard/invoices/new");
  await expect(seen(page, "$120.00")).toBeVisible();
  await addCredit(page, "20");
  await page.getByRole("button", { name: "+ Add free hours" }).click();
  await page.getByLabel("Free hours", { exact: true }).fill("0.5");

  const download = await makeInvoice(page);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  const path = await download.path();
  const bytes = (await readFile(path)).toString("latin1");
  expect(bytes).toContain("$80.00/h");
  expect(bytes).toContain("Your rate saves you $90.00 on this invoice.");
});

test("removing the credit brings the total back", async ({ page }) => {
  await openNewInvoice(page);
  await addCredit(page, "20");
  await expect(total(page)).toContainText("$100.00");
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(total(page)).toContainText("$120.00");
  await expect(row(page, REASON)).toHaveCount(0);
});

test("a credit larger than the invoice says so and blocks the preview", async ({ page }) => {
  await openNewInvoice(page);
  await addCredit(page, "500");
  await expect(
    page.getByText("This credit is $380.00 more than the invoice. Make it smaller to continue."),
  ).toBeVisible();
  await expect(previewButton(page)).toBeDisabled();
});

test("a credit with no reason shows its error and blocks the preview; free hours can be added once", async ({
  page,
}) => {
  await openNewInvoice(page);
  await page.getByRole("button", { name: "+ Add a credit" }).click();
  await page.getByLabel("Credit amount").fill("20");
  await expect(page.getByText("Say why the credit is given")).toBeVisible();
  await expect(previewButton(page)).toBeDisabled();
  await page.getByLabel("Reason").fill(REASON);
  await expect(previewButton(page)).toBeEnabled();

  await page.getByRole("button", { name: "+ Add free hours" }).click();
  await expect(page.getByRole("button", { name: "+ Add free hours" })).toHaveCount(0);
});
