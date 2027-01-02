import type { Page } from "@playwright/test";

import { FEATURES } from "../src/lib/features";
import { minutesHint, TYPED_NOT_POSITIVE } from "../src/lib/typed-duration";
import { auditPage, expect, shownMonth, startFreshAccount, test, trpc } from "./helpers";

/**
 * Month (2026-10-24 rebuild): the calendar on the left, and on the right one day (‹ › steps, its entries, Log time behind
 * one button) or the whole month's list. The address holds the month, the day and the view. March 2026 is used, so the
 * dates never depend on today.
 */
const MARCH = "/dashboard/month?month=2026-03";

/** A fresh account with time on March 30 (1:00 Alpha, 2:00 Beta) and March 31 (1:30 Gamma), plus `extra` short days. */
async function seed(page: Page, extra = 0) {
  await startFreshAccount(page, "Acme");
  const res = await page.request.get("/api/trpc/clients.list");
  const clients = ((await res.json()) as { result: { data: { projects: { id: string }[] }[] } }).result.data;
  const projectId = clients[0].projects[0].id;
  const add = (date: string, minutes: number, note: string) =>
    trpc(page, "entry.create", { projectId, date, minutes, note });
  await add("2026-03-30", 60, "Alpha work");
  await add("2026-03-30", 120, "Beta work");
  await add("2026-03-31", 90, "Gamma work");
  for (let i = 0; i < extra; i++) await add(`2026-03-${String(2 + i).padStart(2, "0")}`, 30, `Filler ${i + 1}`);
}

const cell = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^${date}: `) });
const dayCard = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("a picked day shows on the right, ‹ › step days across the month's edge, and the address keeps it", async ({
  page,
  isPhone,
}) => {
  await seed(page);
  await page.goto(MARCH);
  // Not this month, so it opens on the last day with time.
  await expect(dayCard(page, "Tuesday, March 31")).toContainText("Gamma work");
  await expect(cell(page, "2026-03-31")).toHaveAttribute("aria-pressed", "true");

  await cell(page, "2026-03-30").click();
  await expect(page).toHaveURL(/date=2026-03-30/);
  const monday = dayCard(page, "Monday, March 30");
  await expect(monday).toContainText("Alpha work");
  await expect(monday).toContainText("Beta work");
  await expect(cell(page, "2026-03-30")).toHaveAttribute("aria-pressed", "true");

  await test.step("‹ › step days and cross into the next month and back", async () => {
    await monday.getByRole("button", { name: "Next day" }).click();
    await expect(dayCard(page, "Tuesday, March 31")).toBeVisible();
    await page.getByRole("button", { name: "Next day" }).click();
    await expect(page).toHaveURL(/month=2026-04.*date=2026-04-01|date=2026-04-01.*month=2026-04/);
    await expect(shownMonth(page)).toHaveText("April 2026");
    await expect(cell(page, "2026-04-01")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Previous day" }).click();
    await expect(shownMonth(page)).toHaveText("March 2026");
    await expect(dayCard(page, "Tuesday, March 31")).toContainText("Gamma work");
  });

  await test.step("a reload comes back to the same day", async () => {
    await page.reload();
    await expect(dayCard(page, "Tuesday, March 31")).toContainText("Gamma work");
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await auditPage(page, "month-day", isPhone);
});

test("the day's Log time form is open at once, and the time lands on that day and in the calendar", async ({
  page,
}) => {
  await seed(page);
  await page.goto(`${MARCH}&date=2026-03-31`);
  const card = dayCard(page, "Tuesday, March 31");
  await card.getByLabel("Time to add").fill("2");
  await card.getByLabel("Description").fill("Delta work");
  await card.getByRole("button", { name: /^Log time/ }).click();
  await expect(card).toContainText("Delta work");
  await expect(cell(page, "2026-03-31")).toHaveAccessibleName(/^2026-03-31: 3:30/);
  // There is no button to open or hide the form any more.
  await expect(card.getByRole("button", { name: /^(Log time on|Hide the form)/ })).toHaveCount(0);
});

test("the Month view lists every entry, the search narrows it, and a day in it opens that day", async ({ page }) => {
  await seed(page);
  await page.goto(MARCH);
  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page).toHaveURL(/view=month/);
  const list = page.getByRole("region", { name: "All entries this month" });
  await expect(list.getByRole("heading", { level: 2 })).toHaveText("All entries this month (3)");
  // Export sits in the list's own header, on its title's line: it exports these entries.
  const exportMenu = list.getByRole("button", { name: /^(Share & export|Export)$/ });
  const listTitle = await list.getByRole("heading", { level: 2 }).boundingBox();
  const exportBox = await exportMenu.boundingBox();
  if (!listTitle || !exportBox) throw new Error("no list header");
  expect(Math.abs(listTitle.y + listTitle.height / 2 - (exportBox.y + exportBox.height / 2))).toBeLessThanOrEqual(4);
  expect(exportBox.x).toBeGreaterThan(listTitle.x + listTitle.width);

  await list.getByRole("searchbox", { name: "Search entries" }).fill("beta");
  await expect(list.getByRole("heading", { level: 2 })).toHaveText("All entries this month (1)");
  await list.getByRole("searchbox", { name: "Search entries" }).fill("");

  await page.reload(); // the view is in the address
  await expect(list).toBeVisible();

  await list.getByRole("button", { name: "Open Monday, March 30" }).click();
  await expect(page).toHaveURL(/date=2026-03-30/);
  await expect(page).not.toHaveURL(/view=month/);
  await expect(page.getByRole("button", { name: "Day", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dayCard(page, "Monday, March 30")).toContainText("Alpha work");

  await page.goBack(); // Back returns to the whole month
  await expect(page.getByRole("region", { name: "All entries this month" })).toBeVisible();
});

test("an entry dragged from the day onto another calendar day moves there, and Undo moves it back", async ({
  page,
  isPhone,
}) => {
  test.skip(isPhone, "dragging is a mouse shortcut; a phone moves an entry with its Day field");
  await seed(page);
  await page.goto(`${MARCH}&date=2026-03-31`);
  await page.getByRole("button", { name: /^Drag General 1:30 to another day/ }).dragTo(cell(page, "2026-03-25"));
  await expect(page.getByText("Moved to Wednesday, March 25.")).toBeVisible();
  await expect(cell(page, "2026-03-25")).toHaveAccessibleName(/^2026-03-25: 1:30/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(cell(page, "2026-03-31")).toHaveAccessibleName(/^2026-03-31: 1:30/);
  await expect(cell(page, "2026-03-25")).toHaveAccessibleName(/^2026-03-25: 0:00/);
});

test("on a wide screen the calendar column is sticky under the top bar (whole-month view)", async ({
  page,
  isPhone,
}) => {
  test.skip(isPhone, "on a phone the calendar sits under the day and scrolls with the page");
  await page.setViewportSize({ width: 1280, height: 700 });
  await seed(page, 12);
  await page.goto(`${MARCH}&view=month`);
  await expect(page.getByRole("region", { name: "All entries this month" })).toBeVisible();
  const calendar = page.getByRole("region", { name: "Calendar", exact: true });
  // The list is 5 rows a page now, so it is often shorter than the left column and the page has little room to
  // scroll with the column pinned; the contract is the pinning rule itself (under the top bar, 6rem).
  const pinned = await calendar.evaluate((el) => {
    const column = el.parentElement as HTMLElement;
    const style = getComputedStyle(column);
    return { position: style.position, top: style.top };
  });
  expect(pinned).toEqual({ position: "sticky", top: `${6 * 16}px` });
});

test("on a wide screen the Day view is a bento grid whose tiles close into a rectangle", async ({ page, isPhone }) => {
  test.skip(isPhone, "on a phone the tiles stack in one column");
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page);
  await page.goto(MARCH);
  const box = async (name: string) => {
    const b = await page.getByRole("region", { name, exact: true }).boundingBox();
    if (!b) throw new Error(`no ${name}`);
    return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height };
  };
  await expect(dayCard(page, "Tuesday, March 31")).toContainText("Gamma work");
  await expect(async () => {
    const calendar = await box("Calendar");
    const day = await box("Tuesday, March 31");
    const month = await box("March 2026");
    const week = await box("Week of Mar 30");
    // Left column: the calendar, then "March 2026"; right column: the day. Both columns end on the same line.
    expect(day.left).toBeGreaterThan(calendar.right);
    expect(month.top).toBeGreaterThan(calendar.bottom);
    expect(Math.abs(month.bottom - day.bottom)).toBeLessThanOrEqual(1);
    // The week card runs under both, from the calendar's left edge to the day's right edge.
    expect(week.top).toBeGreaterThan(month.bottom);
    expect(Math.abs(week.left - calendar.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(week.right - day.right)).toBeLessThanOrEqual(1);
  }).toPass();
  await expect(page.getByRole("region", { name: "March 2026", exact: true })).toContainText("2 days worked");
  // The page-wide controls on the title's line: the switch and the filter in one row, ending on the day's right edge.
  // Export is not up here: it lives in the Month view's list, the entries it exports.
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  const toolbar = await page.getByTestId("timesheet-toolbar").boundingBox();
  const switcher = await page.getByRole("group", { name: "Show" }).boundingBox();
  const filterBox = await page.getByRole("combobox", { name: "Filter by project" }).boundingBox();
  if (!title || !toolbar || !switcher || !filterBox) throw new Error("no toolbar");
  expect(toolbar.y).toBeLessThan(title.y + title.height); // beside the title, not on a row of its own
  expect(Math.abs(switcher.y + switcher.height / 2 - (filterBox.y + filterBox.height / 2))).toBeLessThanOrEqual(2);
  // The header keeps its 4px inset (px-1), the same as the title's icon on the left.
  expect(Math.abs(filterBox.x + filterBox.width - (await box("Tuesday, March 31")).right)).toBeLessThanOrEqual(5);
  await expect(page.getByRole("button", { name: /^(Share & export|Export)$/ })).toHaveCount(0);
  await page.screenshot({ path: "e2e/report/month-bento-1440.png", fullPage: true });
  // Narrower, the toolbar wraps under the title but the switch stays beside the filter, by the column it changes.
  for (const width of [1200, 1024, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(async () => {
      const show = await page.getByRole("group", { name: "Show" }).boundingBox();
      const filter = await page.getByRole("combobox", { name: "Filter by project" }).boundingBox();
      if (!show || !filter) throw new Error("no toolbar");
      expect(filter.x - (show.x + show.width), `gap at ${width}px`).toBeLessThanOrEqual(12);
    }).toPass();
  }
});

test("on a phone the toolbar sits under the title, then the day, then the calendar", async ({ page, isPhone }) => {
  test.skip(!isPhone, "phone only");
  await seed(page);
  await page.goto(MARCH);
  const switcher = await page.getByRole("group", { name: "Show" }).boundingBox();
  const filter = await page.getByRole("combobox", { name: "Filter by project" }).boundingBox();
  const calendar = await page.getByRole("region", { name: "Calendar", exact: true }).boundingBox();
  const day = await dayCard(page, "Tuesday, March 31").boundingBox();
  if (!switcher || !filter || !calendar || !day) throw new Error("missing a part");
  // The switch on its own line, then the filter, both above the day.
  expect(filter.y).toBeGreaterThanOrEqual(switcher.y + switcher.height - 1);
  expect(filter.y + filter.height).toBeLessThanOrEqual(day.y + 1);
  expect(day.y + day.height).toBeLessThanOrEqual(calendar.y + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("the several-days panel says why it cannot create 25 or 0 and keeps Create off", async ({ page }) => {
  test.skip(!FEATURES.multiDay, "'Add to several days' is hidden in this release (src/lib/features.ts)");
  await seed(page);
  await page.goto(MARCH);
  await page.getByRole("button", { name: "Add to several days" }).click();
  await page.getByRole("button", { name: /^2026-03-10/ }).click();
  const hours = page.getByLabel("Hours per day");
  const create = page.getByRole("button", { name: /^Create 1 entr/ });
  await hours.fill("25");
  await expect(page.getByText(minutesHint(25), { exact: true })).toBeVisible();
  await expect(create).toBeDisabled();
  await hours.fill("0");
  await expect(page.getByText(TYPED_NOT_POSITIVE, { exact: true })).toBeVisible();
  await expect(create).toBeDisabled();
  await hours.fill("2");
  await expect(page.getByText("= 2:00", { exact: true })).toBeVisible();
  await expect(create).toBeEnabled();
});
