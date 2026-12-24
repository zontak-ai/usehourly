import { toISODate } from "../src/lib/dates";
import { warmRanges } from "../src/lib/warm-pages";
import { isReadableRouterState } from "../src/server/schemas/router-state-tree";
import { dayTotal, expect, startFreshAccount, test } from "./helpers";

/**
 * A page switch should feel instant. Two things make it so and are checked here in a real browser:
 * 1. once a page has settled, the busy tab pages' data is pre-cached, so opening Month asks the server for no entries;
 * 2. a slow switch shows a thin progress line at the top (the old page stays until the new one is in), and the line
 *    goes away when the new page arrives.
 * The last test checks that the Worker's header check (issue 1166) accepts what the browser sends on a page switch.
 */

test("Time opens on pre-cached entries after another page has settled", async ({ page }) => {
  await startFreshAccount(page);
  await page.getByLabel("Time to add").fill("1:30");
  await page.getByRole("button", { name: "Log time" }).click();
  await expect(dayTotal(page)).toContainText("1:30");
  // Another page (logging time marks cached entries as stale, which is right: they changed). The pre-cache waits 3
  // seconds and an idle moment, then asks for Month's entries with Month's own ranges.
  const { month } = warmRanges(toISODate(new Date()));
  const monthRange = `"from":"${month.from}","to":"${month.to}"`;
  const preCached = page.waitForResponse((r) => {
    const url = decodeURIComponent(r.url());
    return url.includes("/api/trpc/") && url.includes("entry.list") && url.includes(monthRange);
  });
  await page.goto("/dashboard/invoices");
  await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();
  await preCached;
  await page.waitForLoadState("networkidle");

  const asked: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/trpc/")) asked.push(decodeURIComponent(r.url().split("/api/trpc/")[1].split("?")[0]));
  });
  await page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: "Time" }).click();
  await expect(page.getByRole("heading", { name: /Monthly calendar/, level: 1 })).toBeVisible();
  // The entry logged before shows without waiting for the server: it came from the cache.
  await expect(dayTotal(page)).toContainText("1:30");
  await page.waitForLoadState("networkidle");
  expect(asked.join(","), "Time should not ask for its entries again").not.toMatch(/entry\.list/);
});

test("a slow page switch shows the progress line until the page arrives", async ({ page }) => {
  await startFreshAccount(page);
  await page.waitForLoadState("networkidle");
  // Hold the Account page's server answer for 1.5 seconds, like a cold start.
  await page.route(/\/dashboard\/account(\?|$)/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  const bar = page.getByTestId("route-progress");
  await expect(bar).toHaveCount(0);
  await page.getByRole("button", { name: /^Account menu for/ }).click();
  await page.getByRole("menuitem", { name: "Account" }).click();
  await expect(bar).toBeVisible();
  // The old page is still there while it waits: nothing went blank.
  await expect(page.getByLabel("Time to add")).toBeVisible();
  await expect(page).toHaveURL(/dashboard\/account/, { timeout: 10_000 });
  await expect(bar).toHaveCount(0);
});

test("the router state the browser sends on a page switch is readable for the Worker", async ({ page }) => {
  await startFreshAccount(page);
  await page.goto("/dashboard/invoices");
  await expect(page.getByRole("heading", { name: "Invoices", level: 1 })).toBeVisible();

  // This app runs `next start` without custom-worker.ts, so the check is called on the real headers here instead of
  // reading the Worker's answer.
  const headers: string[] = [];
  page.on("request", (r) => {
    const header = r.headers()["next-router-state-tree"];
    if (header !== undefined) headers.push(header);
  });
  await page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: "Time" }).click();
  await expect(page.getByRole("heading", { name: /Monthly calendar/, level: 1 })).toBeVisible();

  expect(headers.length).toBeGreaterThan(0);
  for (const header of headers) expect(isReadableRouterState(header), header).toBe(true);
});
