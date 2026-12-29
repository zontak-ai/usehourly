import type { Locator, Page } from "@playwright/test";

import { dayPanel, expect, firstClient, holdRoute, startFreshAccount, test, trpc } from "./helpers";

/**
 * The totals strip at the top of the Time page (issue 823), on a desktop (1440 wide) and a phone (390 wide). The figures
 * are those of src/__tests__/time-strip-journey.test.ts, made through the API, with the clock pinned to Tuesday,
 * December 15, 2026.
 */
const TODAY = "2026-12-15";

const strip = (page: Page) => page.getByRole("region", { name: "Month totals" });
const calendar = (page: Page) => page.getByRole("region", { name: "Calendar", exact: true });

async function fitScreen(page: Page, isPhone: boolean) {
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
}

async function expectFigures(page: Page, [hours, ready, waiting]: [string, string, string]) {
  await expect(strip(page)).toContainText(`This month ${hours}`);
  await expect(strip(page)).toContainText(`Ready to invoice ${ready}`);
  await expect(strip(page)).toContainText(`Waiting for payment ${waiting}`);
}

/**
 * A $75 project and a non-billable one. December: 60:00 logged, $2,831.25 ready, $4,961.25 on unpaid invoices issued
 * in it. November: 2:00 logged, $150.00 ready, $100.00 on an unpaid invoice. Ends on Time, on today.
 */
async function openDecember(page: Page) {
  await startFreshAccount(page, "Acme");
  const { id: clientId, projects } = await firstClient(page);
  const website = projects[0].id;
  await trpc(page, "project.update", { id: website, hourlyRate: 7500, billable: true });
  const internal = await trpc<{ id: string }>(page, "project.create", {
    clientId,
    name: "Internal",
    hourlyRate: 7500,
    billable: false,
  });
  const log = (projectId: string, date: string, minutes: number) =>
    trpc(page, "entry.create", { projectId, date, minutes, note: "" });

  // The unpaid invoices are made first, from time in earlier months: only the issue date puts them in a month.
  const invoices = [
    { from: "2026-08-01", to: "2026-08-31", issueDate: "2026-12-01", days: [1200, 1200] }, // $3,000.00
    { from: "2026-09-01", to: "2026-09-30", issueDate: "2026-12-14", days: [1200, 369] }, // $1,961.25
    { from: "2026-10-01", to: "2026-10-31", issueDate: "2026-11-30", days: [80] }, // $100.00
  ];
  for (const [invoiceIndex, { from, to, issueDate, days }] of invoices.entries()) {
    for (const [dayIndex, minutes] of days.entries()) {
      await log(website, `${from.slice(0, 7)}-0${dayIndex + 1}`, minutes);
    }
    await trpc(page, "invoice.create", { clientId, from, to, issueDate, number: `E2E-${invoiceIndex + 1}` });
  }
  await log(website, "2026-11-30", 120);
  await log(website, "2026-12-01", 1200);
  await log(website, "2026-12-02", 1065);
  await log(internal.id, "2026-12-03", 1335);

  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
  await page.goto("/dashboard/month");
  await expectFigures(page, ["60:00", "$2,831.25", "$4,961.25"]);
  await page.waitForLoadState("networkidle");
  return { website };
}

test("the strip shows the month once, leads to Totals and follows what is logged", async ({ page, isPhone }) => {
  await fitScreen(page, isPhone);
  const { website } = await openDecember(page);
  const today = dayPanel(page);

  if (isPhone) {
    await test.step("today and its Log time button are on the first screen", async () => {
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await expect(today).toHaveAccessibleName("Tuesday, December 15");
      await expect(today).toBeInViewport();
      const logTime = today.getByRole("button", { name: /^Log time/ });
      await expect(logTime).toBeInViewport({ ratio: 1 });
      const menu = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Time", exact: true }) });
      const button = await logTime.boundingBox();
      const bar = await menu.last().boundingBox();
      expect((button?.y ?? 9999) + (button?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);
    });
  }

  await test.step("the month's hours stand once, and the tile keeps its goal bar and facts", async () => {
    await expect(page.getByText("60:00", { exact: true }).locator("visible=true")).toHaveCount(1);
    await expect(page.getByText("60:00 logged")).toHaveCount(0);
    const tile = page.getByRole("region", { name: "This month", exact: true });
    await expect(tile.getByRole("progressbar", { name: "Hours this month" })).toBeVisible();
    await expect(tile).toContainText("3 days worked");
  });

  await test.step("both money figures open Totals", async () => {
    for (const name of [/^Ready to invoice/, /^Waiting for payment/]) {
      await strip(page).getByRole("link", { name }).click();
      await expect(page).toHaveURL(/\/dashboard\/report/);
      await expect(page.getByRole("heading", { name: /^Year summary/, level: 1 })).toBeVisible();
      await page.goto("/dashboard/month");
    }
  });

  await test.step("with a project filter the strip keeps every project; the header has the project's hours", async () => {
    const filter = page.getByRole("combobox", { name: "Filter by project" });
    await filter.selectOption(website);
    await expect(page.getByText("37:45 logged on this project")).toBeVisible();
    await expect(strip(page)).toContainText("This month 60:00");
    await filter.selectOption("");
  });

  await test.step("logging 1 hour today changes the strip without a reload", async () => {
    await today.getByRole("radio", { name: "General" }).click();
    await today.getByRole("button", { name: "1 hour", exact: true }).click();
    await today.getByRole("button", { name: /^Log time/ }).click();
    await expect(strip(page)).toContainText("This month 61:00");
    await expect(strip(page)).toContainText("Ready to invoice $2,906.25");
  });
});

test("another month changes all three figures, and nothing jumps while it loads", async ({ page, isPhone }) => {
  await fitScreen(page, isPhone);
  await openDecember(page);
  const title = page.getByRole("heading", { name: "Monthly calendar", level: 1 });
  // Page coordinates: on a phone Playwright scrolls down to reach the arrow.
  const top = async (part: Locator) =>
    ((await part.boundingBox())?.y ?? Number.NaN) + (await page.evaluate(() => window.scrollY));
  const height = async (part: Locator) => (await part.boundingBox())?.height;
  // The first block under the strip: the calendar on a wide screen, the open day on a phone.
  const firstBlock = isPhone ? dayPanel(page) : calendar(page);
  const scroll = () => page.evaluate(() => ({ y: window.scrollY, height: document.documentElement.scrollHeight }));

  const arrow = page.getByRole("button", { name: "Previous month" });
  await arrow.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await arrow.click({ trial: true }); // so the real click scrolls nothing more
  const before = {
    title: await top(title),
    strip: await top(strip(page)),
    stripHeight: await height(strip(page)),
    firstBlock: await top(firstBlock),
    scroll: await scroll(),
  };
  if (isPhone) expect(before.scroll.y).toBeGreaterThan(0);

  const held = await holdRoute(page, "**/api/trpc/**timeStrip.month**");
  await arrow.click();
  await held.arrived;

  await test.step("while it loads: no December figure, and the page keeps its place", async () => {
    await expect(strip(page)).toHaveAttribute("aria-busy", "true");
    await expect(calendar(page)).toHaveCount(0); // the loading block is on the screen
    const during = await scroll();
    expect(during.y).toBeGreaterThanOrEqual(before.scroll.y - 1);
    expect(during.height).toBeGreaterThanOrEqual(before.scroll.height - 1);
    await expect(strip(page)).not.toContainText(/60:00|\$2,831\.25|\$4,961\.25/);
    expect(await top(title)).toBeCloseTo(before.title, 0);
    expect(await top(strip(page))).toBeCloseTo(before.strip, 0);
    expect(await height(strip(page))).toBe(before.stripHeight);
  });
  held.release();

  await test.step("November's figures, with the first block where December's was", async () => {
    await expectFigures(page, ["2:00", "$150.00", "$100.00"]);
    await expect(calendar(page)).toBeVisible();
    if (isPhone) await expect(dayPanel(page)).toHaveAccessibleName("Monday, November 30");
    expect(await top(firstBlock)).toBeCloseTo(before.firstBlock, 0);
  });
});

test("without a rate the strip holds the hours only", async ({ page, isPhone }) => {
  await fitScreen(page, isPhone);
  await startFreshAccount(page);

  await expect(strip(page)).toHaveText("This month 0:00");
  await expect(strip(page).getByRole("link")).toHaveCount(0);

  const today = dayPanel(page);
  await today.getByRole("button", { name: "1 hour", exact: true }).click();
  await today.getByRole("button", { name: /^Log time/ }).click();
  await expect(strip(page)).toHaveText("This month 1:00");
  await expect(strip(page).getByRole("link")).toHaveCount(0);
});
