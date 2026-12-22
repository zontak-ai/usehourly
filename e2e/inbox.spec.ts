import type { Page } from "@playwright/test";

import { addDays } from "../src/lib/dates";
import { FEATURES } from "../src/lib/features";
import { expect, logTimeWithToken, setTheme, signUpReady, test, today, trpc } from "./helpers";

test.skip(!FEATURES.agentInbox, "Inbox is hidden in this release (src/lib/features.ts)");

/**
 * Inbox: an assistant's drafts by day with their proof, approved one by one, after an edit, or all at once. Four drafts
 * over two days, logged through the MCP endpoint with a drafts-only token, as an assistant does. What an approval
 * confirms when an assistant writes at the same moment is in src/__tests__/inbox-journey.test.ts.
 */

const PROJECT = "Shared Co / General";
const THUMB_PX = 44;

async function seedDrafts(page: Page) {
  await signUpReady(page);
  const { token } = await trpc<{ token: string }>(page, "account.createApiToken", {
    name: "Claude",
    access: "write",
    expires: "never",
  });
  const log = (date: string, minutes: number, note: string, proof?: string[]) =>
    logTimeWithToken(page, { token, project: PROJECT, date, minutes, note, proof });
  const newest = today();
  const before = addDays(newest, -1);
  await log(before, 120, "Checkout page");
  await log(before, 15, "Standup");
  await log(newest, 60, "Login fix", ["PR 12 merged", "CI green"]);
  await log(newest, 30, "Code review");
  return { log, newest };
}

const lines = (page: Page) => page.locator("li[data-draft-id]");
const approve = (page: Page, time: string) =>
  page.getByRole("button", { name: `Approve ${PROJECT} ${time}`, exact: true });
const edit = (page: Page, time: string) => page.getByRole("button", { name: `Edit ${PROJECT} ${time}`, exact: true });
const announced = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const waiting = (page: Page) =>
  page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: /^Inbox/ });

test("four drafts over two days: the layout fits, light and dark, and Approve all empties the list", async ({
  page,
  isPhone,
  audit,
  a11y,
  shot,
}) => {
  await seedDrafts(page);
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/dashboard/inbox");

  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();
  await expect(page.getByText("3:45 waiting · 4 drafts")).toBeVisible();
  await expect(lines(page)).toHaveCount(4);
  await expect(waiting(page)).toHaveAccessibleName("Inbox 4 waiting");
  const days = page.getByRole("region").filter({ has: lines(page) });
  await expect(days).toHaveCount(2);
  await expect(days.first()).toContainText("Login fix");
  await expect(days.last()).toContainText("Checkout page");
  await expect(lines(page).filter({ hasText: "Login fix" }).getByRole("list", { name: "Proof" })).toContainText(
    "PR 12 merged",
  );
  await expect(page.getByRole("region", { name: "This week" })).toContainText("Confirmed");

  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await audit(`Inbox, ${theme}`);
    await a11y(`inbox-${theme}`);
    await shot(`inbox-${theme}`);
    await edit(page, "1:00").click();
    await expect(page.getByRole("button", { name: "Save and approve" })).toBeVisible();
    await audit(`Inbox with the edit form open, ${theme}`);
    if (isPhone) {
      for (const button of await page.locator("[data-draft-id] button").all()) {
        expect((await button.boundingBox())?.height ?? 0, await button.innerText()).toBeGreaterThanOrEqual(THUMB_PX);
      }
    }
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const cut = await page
    .locator("nav[aria-label='Main pages'] a, li[data-draft-id] button")
    .evaluateAll((all) => all.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
  expect(cut, "words cut off").toEqual([]);

  await page.getByRole("button", { name: "Approve all" }).click();
  await expect(page.getByText("Nothing is waiting")).toBeVisible();
  await expect(announced(page, "Approved 4 drafts.")).toHaveCount(1);
  await expect(waiting(page)).toHaveAccessibleName("Inbox");
  await audit("Inbox, empty");
});

test("with the keyboard only: approve a line, edit and approve another, and the focus follows", async ({ page }) => {
  await seedDrafts(page);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("editAndApprove")) sent.push(r.url());
  });
  await page.goto("/dashboard/inbox");
  await expect(lines(page)).toHaveCount(4);

  await approve(page, "1:00").focus();
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveCount(3);
  await expect(announced(page, `Approved ${PROJECT} 1:00.`)).toHaveCount(1);
  await expect(approve(page, "0:30")).toBeFocused();
  await expect(waiting(page)).toHaveAccessibleName("Inbox 3 waiting");

  await page.keyboard.press("Shift+Tab");
  await expect(edit(page, "0:30")).toBeFocused();
  await page.keyboard.press("Enter");
  const time = page.getByLabel("Time", { exact: true });
  await expect(time).toBeFocused();
  await expect(page.getByRole("button", { name: "Approve all" })).toBeDisabled();
  await time.fill("soon");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Try 1.5, 1:30 or 90m")).toBeVisible();
  expect(sent).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(edit(page, "0:30")).toBeFocused();
  await expect(lines(page)).toHaveCount(3);

  await page.keyboard.press("Enter");
  await time.fill("0:45");
  await page.getByLabel("Description").focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Code review, two files");
  await page.getByRole("button", { name: "Save and approve" }).focus();
  await page.keyboard.press("Enter");
  await expect(lines(page)).toHaveCount(2);
  await expect(announced(page, `Approved ${PROJECT} 0:45.`)).toHaveCount(1);

  for (const left of [1, 0]) {
    await expect(page.locator("[data-approve]:focus")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(lines(page)).toHaveCount(left);
  }
  await expect(page.locator("[data-page-heading]")).toBeFocused();
  await page.goto("/dashboard/month");
  await expect(page.getByText("Code review, two files").first()).toBeVisible();
});

test("a draft added or changed after the page loaded stays; a failed load offers a retry", async ({ page }) => {
  const { log, newest } = await seedDrafts(page);
  await page.goto("/dashboard/inbox");
  await expect(lines(page)).toHaveCount(4);
  await log(newest, 5, "Added late");
  const id = await lines(page).filter({ hasText: "Standup" }).getAttribute("data-draft-id");
  await trpc(page, "entry.update", { id, minutes: 20 });

  await page.getByRole("button", { name: "Approve all" }).click();
  await expect(announced(page, "Approved 3 of 4.")).toBeVisible();
  await expect(lines(page)).toHaveCount(2);
  await expect(lines(page).filter({ hasText: "Standup" })).toContainText("0:20");
  await expect(lines(page).filter({ hasText: "Added late" })).toBeVisible();

  // Every call of the batch is refused with a 200, so the browser logs no failed request.
  const url = /\/api\/trpc\/[^?]*entry\.drafts/;
  await page.route(url, (route) => {
    const calls = new URL(route.request().url()).pathname.split(",").length;
    const refusal = {
      error: { message: "No.", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } },
    };
    return route.fulfill({ status: 200, json: Array.from({ length: calls }, () => refusal) });
  });
  await page.reload();
  await expect(page.getByText("Couldn't load your drafts.")).toBeVisible();
  await expect(page.getByText("Nothing is waiting")).toHaveCount(0);
  await page.unroute(url);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(lines(page)).toHaveCount(2);
});
