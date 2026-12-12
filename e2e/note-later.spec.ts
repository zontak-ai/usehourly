import type { Page } from "@playwright/test";

import { dayPanel, expect, startFreshAccount, test } from "./helpers";

// Log first, note later: time goes in with no description, and the note follows from the row's "+ Add note" in an
// entries list. After a log that is the only note prompt on screen.

/** The entries of the browser's today, as the server has them. */
async function serverEntries(page: Page) {
  const day = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const input = encodeURIComponent(JSON.stringify({ 0: { from: day, to: day } }));
  const res = await page.request.get(`/api/trpc/entry.list?batch=1&input=${input}`);
  const body = (await res.json()) as { result: { data: { note: string; minutes: number }[] } }[];
  return body[0].result.data.map((e) => ({ minutes: e.minutes, note: e.note })).sort((a, b) => a.minutes - b.minutes);
}

const shot = (page: Page, project: string, name: string) =>
  page.screenshot({ path: `e2e/report/note-later/${project}-${name}.png`, caret: "initial" });

/** Logs a time with Enter and nothing in the description, and waits until the row offers its "+ Add note". */
async function logBare(page: Page, time: string, label: string) {
  await page.getByLabel("Time to add").fill(time);
  await page.getByLabel("Time to add").press("Enter");
  await expect(page.getByRole("button", { name: `Add a note to General ${label}` })).toBeVisible();
}

test("one log with no note shows one note prompt: the row's + Add note", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await logBare(page, "1:30", "1:30");

  await test.step("only the row's button asks for a note; the Log time box stays the next entry's", async () => {
    await expect(dayPanel(page).getByRole("button", { name: "Add a note to General 1:30" })).toBeVisible();
    await expect(page.getByLabel(/you just logged/)).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Entries with no note" })).toHaveCount(0);
    await expect(page.getByText("Enter saves it to that entry")).toHaveCount(0);
    await expect(page.getByLabel("Description")).toHaveAttribute(
      "placeholder",
      "What did you work on? (optional, you can add it later)",
    );
    await expect(page.getByLabel("Description")).toHaveValue("");
  });

  await test.step("screenshots for the PR", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "e2e/report/note-later/one-prompt-390.png", caret: "initial" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: "e2e/report/note-later/one-prompt-1440.png", caret: "initial" });
  });

  await test.step("text typed after the log belongs to the next entry", async () => {
    await page.getByLabel("Description").fill("Plugin updates");
    await page.getByLabel("Time to add").fill("2h");
    await page.getByLabel("Time to add").press("Enter");
    await expect
      .poll(() => serverEntries(page))
      .toEqual([
        { minutes: 90, note: "" },
        { minutes: 120, note: "Plugin updates" },
      ]);
  });

  await test.step("the row's + Add note still saves onto its own entry", async () => {
    await page.getByRole("button", { name: "Add a note to General 1:30" }).click();
    await page.getByLabel("Note for General 1:30").fill("Homepage hero");
    await page.getByLabel("Note for General 1:30").press("Enter");
    await expect(dayPanel(page)).toContainText("Homepage hero");
    await expect
      .poll(() => serverEntries(page))
      .toEqual([
        { minutes: 90, note: "Homepage hero" },
        { minutes: 120, note: "Plugin updates" },
      ]);
  });
});

test("+ Add note in the entries lists of Today, Week and Month: Enter saves, Escape cancels", async ({
  page,
}, info) => {
  await startFreshAccount(page, "Acme");
  await logBare(page, "1h", "1:00");
  await logBare(page, "2h", "2:00");
  await logBare(page, "45m", "0:45");

  await test.step("Today", async () => {
    await page.getByRole("button", { name: "Add a note to General 1:00" }).click();
    const box = page.getByLabel("Note for General 1:00");
    await expect(box).toBeFocused();
    await box.fill("Kick-off call");
    await shot(page, info.project.name, "3-add-note");
    await box.press("Enter");
    await expect(dayPanel(page)).toContainText("Kick-off call");
    await expect(page.getByRole("button", { name: "Add a note to General 1:00" })).toHaveCount(0);

    await page.getByRole("button", { name: "Add a note to General 2:00" }).click();
    await page.getByLabel("Note for General 2:00").fill("never mind");
    await page.getByLabel("Note for General 2:00").press("Escape");
    await expect(page.getByRole("button", { name: "Add a note to General 2:00" })).toBeVisible();
    await expect(page.getByText("never mind")).toHaveCount(0);
  });

  await test.step("Week", async () => {
    await page.goto("/dashboard/month");
    await page.getByRole("button", { name: "Add a note to General 2:00" }).first().click();
    await page.getByLabel("Note for General 2:00").fill("Design review");
    await page.getByLabel("Note for General 2:00").press("Enter");
    await expect(page.getByText("Design review").first()).toBeVisible();
  });

  await test.step("Month", async () => {
    await page.goto("/dashboard/month");
    await page.getByRole("button", { name: "Add a note to General 0:45" }).first().click();
    await page.getByLabel("Note for General 0:45").fill("Invoices sent");
    await page.getByLabel("Note for General 0:45").press("Enter");
    await expect(page.getByText("Invoices sent").first()).toBeVisible();
  });

  await expect
    .poll(() => serverEntries(page))
    .toEqual([
      { minutes: 45, note: "Invoices sent" },
      { minutes: 60, note: "Kick-off call" },
      { minutes: 120, note: "Design review" },
    ]);
});
