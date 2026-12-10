import type { Page } from "@playwright/test";

import { entryAction, expect, hold, openEntryEdit, refuse, SLOW, startFreshAccount, test } from "./helpers";

/**
 * Adding, editing and deleting an entry show on screen at once; the server's answer only confirms them. Each test
 * holds the server's answer back for four seconds (or has it refuse) and checks the screen within a second and a half.
 */

async function addEntry(page: Page, time: string, note: string) {
  await page.getByPlaceholder(/Time:/).fill(time);
  await page.getByLabel("Description").fill(note);
  await page.getByRole("button", { name: /Log time/ }).click();
}

test("a new entry is in the list and the form is clear before the server has answered", async ({ page }) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/month");
  await hold(page, "entry.create", SLOW);
  const typedAt = Date.now();
  await addEntry(page, "90m", "Added instantly");
  await expect(page.getByText("Added instantly")).toBeVisible({ timeout: 1500 });
  await expect(page.getByPlaceholder(/Time:/)).toHaveValue(""); // ready for the next one
  expect(Date.now() - typedAt).toBeLessThan(SLOW - 1000); // the server had not answered yet
  // an unconfirmed entry cannot be edited or deleted yet (Delete lives in the edit form, and Edit is off)
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  // once the server confirms, it is a normal entry again
  await expect(page.getByRole("listitem").filter({ hasText: "Added instantly" })).not.toHaveAttribute(
    "aria-busy",
    "true",
    {
      timeout: SLOW + 6000,
    },
  );
  const card = await openEntryEdit(page);
  await expect(card.getByRole("button", { name: "Delete", exact: true })).toBeEnabled();
  await card.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Added instantly")).toHaveCount(1);
});

test("when the server refuses a new entry, it disappears and what was typed comes back", async ({ page }) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/month");
  await refuse(page, "entry.create", "Refused on purpose.");
  await addEntry(page, "2h", "Will be refused");
  await expect(page.getByText("Refused on purpose.")).toBeVisible();
  await expect(page.getByText("Will be refused", { exact: true }).first()).toBeVisible(); // given back in the form
  await expect(page.getByPlaceholder(/Time:/)).toHaveValue("2h");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveCount(0); // the optimistic row is gone
});

test("deleting an entry removes it at once, and an edit shows its new time at once", async ({ page }) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/month");
  await addEntry(page, "1h", "Edit then delete me");
  const card = await openEntryEdit(page); // waits until the server has confirmed it
  await expect(card.getByRole("button", { name: "Delete", exact: true })).toBeEnabled();
  await card.getByRole("button", { name: "Cancel" }).click();

  await hold(page, "entry.update", SLOW);
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page.getByLabel("Time", { exact: true }).fill("3h");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("3:00", { exact: true }).locator("visible=true").first()).toBeVisible({ timeout: 1500 }); // new time, form closed
  await page.unroute("**/api/trpc/entry.update*");
  await expect(page.getByText("3:00", { exact: true }).locator("visible=true").first()).toBeVisible({
    timeout: SLOW + 6000,
  }); // and it stays

  await hold(page, "entry.delete", SLOW);
  await entryAction(page, "Delete");
  await page.getByRole("region", { name: "Delete this entry?" }).getByRole("button", { name: "Delete entry" }).click();
  await expect(page.getByText("Edit then delete me")).toHaveCount(0, { timeout: 1500 });
});
