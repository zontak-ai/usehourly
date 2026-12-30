import type { Page } from "@playwright/test";

import { expect, test, withSharedAccount } from "./helpers";

/**
 * The free tools in a browser: from the home page's footer to the list, to each tool and its result, with no account.
 * Each journey sets both widths itself. The window is tall, so every link is on screen and fetched ahead as the page
 * loads: what is sent after that would come from the typing.
 */
const SCREENS = [
  { width: 390, height: 2000 },
  { width: 1440, height: 2000 },
];

const ZONE = "America/New_York";

/** Opens the tool from the footer and the list, then waits for a freshly loaded page. */
async function openTool(page: Page, name: string) {
  await page.locator("footer").getByRole("link", { name: "Free tools" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Free tools" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.reload();
  await page.waitForLoadState("networkidle"); // typed before the page's script runs, the text would be lost
}

/** Does `use` on the loaded page and checks that it asked the server for nothing and did not widen the page. */
async function expectNothingSent(page: Page, width: number, use: () => Promise<void>) {
  const sent: string[] = [];
  const note = (request: { url: () => string }) => sent.push(request.url());
  page.on("request", note);
  await use();
  page.off("request", note);
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

test.describe("the free tools without an account", () => {
  test.use({ timezoneId: ZONE });

  for (const screen of SCREENS) {
    test(`at ${screen.width} px: the footer leads to each tool, which answers in the browser`, async ({ page }) => {
      await page.setViewportSize(screen);
      await page.goto("/");
      await page.waitForLoadState("networkidle");

      await openTool(page, "Hours calculator");
      await expectNothingSent(page, screen.width, async () => {
        await page.getByLabel("One time per line").fill("1:30\n45m");
        await expect(page.getByText("2.25 hours", { exact: true })).toBeVisible();
      });

      await openTool(page, "Time between two times");
      await expectNothingSent(page, screen.width, async () => {
        await page.getByLabel("Start", { exact: true }).fill("22:30");
        await page.getByLabel("End", { exact: true }).fill("01:15");
        await expect(page.getByText("2:45, or 2.75 hours")).toBeVisible();
        await expect(page.getByText("The end is on the next day.")).toBeVisible();
      });

      await openTool(page, "Minutes to decimal hours");
      await expectNothingSent(page, screen.width, async () => {
        await page.getByLabel("Minutes", { exact: true }).fill("135");
        await expect(page.getByText("135 minutes is 2.25 hours")).toBeVisible();
        await expect(page.getByRole("table")).toBeVisible();
      });

      await openTool(page, "Time in another time zone");
      await expect(page.getByLabel("From zone")).toHaveValue(ZONE);
      await expectNothingSent(page, screen.width, async () => {
        await page.getByLabel("Time", { exact: true }).fill("09:00");
        await page.getByLabel("Date", { exact: true }).fill("2026-07-15");
        await page.getByLabel("To zone").selectOption("Europe/Berlin");
        await expect(page.getByText(/15 July.*15:00/)).toBeVisible();
        await expect(page.getByText("+02:00")).toBeVisible();
      });
    });
  }
});

test.describe("the free tools for a signed-in person", () => {
  withSharedAccount(); // reads only

  for (const screen of SCREENS) {
    test(`at ${screen.width} px: the search finds the Hours calculator and opens it`, async ({ page }) => {
      await page.setViewportSize(screen);
      await page.goto("/dashboard/month");
      await page.waitForLoadState("networkidle");
      await page.locator("header").getByRole("button", { name: "Search", exact: true }).click();
      await page.getByRole("combobox", { name: /Search pages, settings/ }).fill("calculator");
      await expect(page.getByRole("option", { name: /Hours calculator/ })).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/tools\/hours-calculator$/);
      await expect(page.getByRole("heading", { level: 1, name: "Hours calculator" })).toBeVisible();
    });
  }
});
