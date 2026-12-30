import type { Locator, Page } from "@playwright/test";

import {
  addEntries,
  boxOf,
  dayEntries,
  dayPanel,
  dayTotal,
  expect,
  firstClient,
  openEntryEdit,
  setTheme,
  startFreshAccount,
  test,
  today,
  topBar,
  trpc,
} from "./helpers";

/**
 * Month on a phone (issue 675): the day and its Log time box first, then a compact grid (rows about 48 px, the hours in
 * 12 px, the week totals in a 40 px column at the end of each row). Every day cell stays a 44 px touch target. Checked
 * at 390 px wide, light and dark, and at 1440 px for the wide order. The month's list (issue 1325): at 390 and 360 px an
 * open entry stays inside the card and the date is a row above the day's entries; at 640 and 1440 px the date stays at
 * their left. March 2026, so no date depends on the real today. The day card (issue 1336): on a phone the Log time form
 * stands above the day's entries, in the document too, and a picked day shows from its start; on a wide screen the
 * entries stay above the form. The logging tests use today.
 */
const MARCH = "/dashboard/month?month=2026-03&date=2026-03-16";
const MARCH_LIST = "/dashboard/month?month=2026-03&view=month";

const allEntries = (page: Page) => page.getByRole("region", { name: "All entries this month" });
/** March 17 in the list: the button that opens the day, and the day's first entry row. */
const march17 = (card: Locator) => ({
  dateButton: card.getByRole("button", { name: "Open Tuesday, March 17" }),
  firstRow: card.getByRole("region", { name: "Tuesday, March 17", exact: true }).locator("li[data-entry-id]").first(),
});

/** The card has not moved sideways (nor can it), and every field and button of its entry rows is inside its edges. */
async function expectFormsInside(card: Locator) {
  expect(await card.evaluate((el) => el.scrollLeft)).toBe(0);
  const outside = await card.evaluate((el) => {
    const edges = el.getBoundingClientRect();
    return [...el.querySelectorAll("li input, li select, li textarea, li button")]
      .map((control) => ({ control, box: control.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.left < edges.left - 0.5 || box.right > edges.right + 0.5))
      .map(({ control }) => control.outerHTML.slice(0, 100));
  });
  expect(outside).toEqual([]);
  const forced = await card.evaluate((el) => {
    el.scrollLeft = 50;
    return el.scrollLeft;
  });
  expect(forced).toBe(0);
}

const cell = (page: Page, date: string) => page.getByRole("button", { name: new RegExp(`^${date}: `) });

const bottomMenu = (page: Page) => page.getByRole("navigation", { name: "Main pages" });

/** The open day's card: its name, the form's time box and button, and the description. */
function dayCard(page: Page) {
  const panel = dayPanel(page);
  return {
    heading: panel.getByRole("heading", { level: 2 }),
    time: panel.getByLabel("Time to add"),
    logTime: panel.getByRole("button", { name: /^Log time/ }),
    description: panel.getByLabel("Description"),
  };
}

/** True when `first` comes before `then` in the document, the order a keyboard and a screen reader follow. */
async function isBefore(first: Locator, then: Locator) {
  return first.evaluate(
    (element, other) =>
      other !== null && (element.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    await then.elementHandle(),
  );
}

/** True when every part is between the bottom of the top bar and the top of the bottom menu: neither covers it. */
async function areUncovered(page: Page, parts: Locator[]) {
  const [header, menu, ...boxes] = await Promise.all([topBar(page), bottomMenu(page), ...parts].map(boxOf));
  return boxes.every((box) => box.y >= header.y + header.height && box.y + box.height <= menu.y);
}

test("#1336: on a phone the Log time form stands above the day's entries", async ({ page, isPhone }) => {
  test.skip(!isPhone, "phone layout");
  await page.setViewportSize({ width: 390, height: 844 });
  await startFreshAccount(page, "Acme");
  await addEntries(page, today(), 5);
  await page.goto("/dashboard/month");
  await expect(dayEntries(page)).toHaveCount(5);
  const { heading, time, logTime, description } = dayCard(page);
  const firstRow = dayEntries(page).first();

  await test.step("the time box and Log time are above the bottom menu without a scroll", async () => {
    await expect.poll(() => areUncovered(page, [time, logTime])).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  await test.step("the day's name and Total, then the form, then the entries", async () => {
    expect(await isBefore(heading, time)).toBe(true);
    expect(await isBefore(dayTotal(page), time)).toBe(true);
    expect(await isBefore(time, firstRow)).toBe(true);
    const [headingBox, totalBox, timeBox, rowBox] = await Promise.all(
      [heading, dayTotal(page), time, firstRow].map(boxOf),
    );
    expect(headingBox.y).toBeLessThan(timeBox.y);
    expect(totalBox.y).toBeLessThan(timeBox.y);
    expect(timeBox.y).toBeLessThan(rowBox.y);
  });

  await test.step("a logged entry is announced, is first under the form, and the page stays", async () => {
    await time.fill("1:00");
    await description.fill("Logged on the phone");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" })); // typing may have moved the page
    await logTime.click();
    const savedLine = dayPanel(page)
      .getByRole("status")
      .filter({ hasText: /^Logged 1:00 on / });
    await expect(savedLine).toBeVisible();
    await expect(dayEntries(page)).toHaveCount(6);
    await expect(firstRow).toContainText("Logged on the phone");
    await page.waitForTimeout(500); // nothing to wait for: a wrong scroll fires no event and would show by now
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await areUncovered(page, [time, savedLine])).toBe(true);
    expect((await boxOf(savedLine)).y).toBeLessThan((await boxOf(firstRow)).y);
  });

  await test.step("turned on its side: entries first, and what was typed stays", async () => {
    await time.fill("0:30");
    await description.fill("Still typing");
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(() => isBefore(firstRow, time)).toBe(true);
    await expect(time).toHaveValue("0:30");
    await expect(description).toHaveValue("Still typing");
  });
});

test("#1336: on a phone a day tapped in the calendar shows from its start", async ({ page, isPhone }) => {
  test.skip(!isPhone, "phone layout");
  await page.setViewportSize({ width: 390, height: 844 });
  await startFreshAccount(page, "Acme");
  await addEntries(page, "2026-03-17", 5);
  await page.goto(MARCH);
  await expect(page.getByRole("region", { name: "Monday, March 16", exact: true })).toBeVisible();
  await expect(dayEntries(page)).toHaveCount(0);

  // The second tap is on the day that is already open, with its entries.
  for (const state of ["another day is open", "the day is already open"]) {
    await test.step(state, async () => {
      const march17Cell = cell(page, "2026-03-17");
      await march17Cell.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await march17Cell.click();
      await expect(page.getByRole("region", { name: "Tuesday, March 17", exact: true })).toBeVisible();
      await expect(dayEntries(page)).toHaveCount(5);
      const { heading, time, logTime } = dayCard(page);
      await expect.poll(() => areUncovered(page, [heading, time, logTime])).toBe(true);
    });
  }
});

test("#1336: on a wide screen the day's entries stay above the Log time form", async ({ page, isPhone }) => {
  test.skip(isPhone, "wide layout");
  await page.setViewportSize({ width: 1440, height: 900 });
  await startFreshAccount(page, "Acme");
  await addEntries(page, today(), 5);
  await page.goto("/dashboard/month");
  await expect(dayEntries(page)).toHaveCount(5);
  const { time } = dayCard(page);
  const lastRow = dayEntries(page).last();
  expect(await isBefore(lastRow, time)).toBe(true);
  const [rowBox, timeBox] = await Promise.all([lastRow, time].map(boxOf));
  expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(timeBox.y);
});

test("on a phone the day and its Log time box come first, above a compact calendar", async ({ page, isPhone }) => {
  test.skip(!isPhone, "phone layout");
  await page.setViewportSize({ width: 390, height: 844 });
  await startFreshAccount(page, "Acme");
  const { id: clientId, projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-16", minutes: 90, note: "Kickoff" });
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-17", minutes: 120, note: "Build" });
  // A day with two projects, in another week so the week of March 16 keeps its totals.
  const second = await trpc<{ id: string }>(page, "project.create", { clientId, name: "Second", hourlyRate: 0 });
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-24", minutes: 45, note: "Plan" });
  await trpc(page, "entry.create", { projectId: second.id, date: "2026-03-24", minutes: 30, note: "Call" });

  for (const mode of ["light", "dark"] as const) {
    await test.step(`${mode}: cells, hours, week column and the day sheet`, async () => {
      // The theme is set after the page load, which resets it.
      await page.goto(MARCH);
      await setTheme(page, mode);
      const expectLook = async () => {
        const root = page.locator("html");
        const dark = /(^|\s)dark(\s|$)/;
        if (mode === "dark") await expect(root).toHaveClass(dark);
        else await expect(root).not.toHaveClass(dark);
      };
      await expectLook();
      const monday = cell(page, "2026-03-16");
      await expect(monday).toHaveAccessibleName(/^2026-03-16: 1:30/);

      // Each day shows one time: the total. The project lines show from 1024px.
      await expect(monday.locator("[data-day-total]")).toBeVisible();
      await expect(monday.locator("[data-day-total]")).toHaveText("1:30");
      await expect(monday.locator("[data-day-project]")).toBeHidden();
      const twoProjects = cell(page, "2026-03-24");
      await expect(twoProjects).toHaveAccessibleName(/^2026-03-24: 1:15/);
      await expect(twoProjects.locator("[data-day-total]")).toBeVisible();
      await expect(twoProjects.locator("[data-day-total]")).toHaveText("1:15");
      await expect(twoProjects.locator("[data-day-project]")).toHaveCount(2);
      for (const line of await twoProjects.locator("[data-day-project]").all()) await expect(line).toBeHidden();

      const box = await monday.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 99).toBeLessThanOrEqual(56); // compact: about 48 px

      const hours = monday.locator("[data-day-total]");
      expect(await hours.evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");

      // The week of Mar 16 (3:30) is a column at the end of its row, a 40 px track whose ribbon sits 2 px apart from Sunday (38 px), level with the row.
      const week = page
        .getByRole("region", { name: "Calendar", exact: true })
        .locator("[data-week-total]")
        .filter({ hasText: "3:30" });
      const weekBox = await week.boundingBox();
      expect(Math.round(weekBox?.width ?? 0)).toBe(38);
      expect(Math.abs((weekBox?.y ?? 0) - (box?.y ?? 0))).toBeLessThan(2);
      expect(weekBox?.x ?? 0).toBeGreaterThan(box?.x ?? 0);

      // The day comes first, the full width of the page, and its Log time box is on screen without scrolling.
      const grid = await page.getByRole("region", { name: "Calendar", exact: true }).boundingBox();
      const day = page.getByRole("region", { name: "Monday, March 16", exact: true });
      const dayBox = await day.boundingBox();
      expect((dayBox?.y ?? 0) + (dayBox?.height ?? 0)).toBeLessThanOrEqual((grid?.y ?? 0) + 1);
      expect(dayBox?.width ?? 0).toBeGreaterThan(330);
      await expect(day.getByLabel("Time to add")).toBeVisible();
      const timeBox = await day.getByLabel("Time to add").boundingBox();
      expect(timeBox?.y ?? 999).toBeLessThan(844);

      // The week card comes after the day, full width, with the week's 3:30; nothing scrolls sideways.
      const weekCard = page.getByRole("region", { name: "Week of Mar 16", exact: true });
      const weekCardBox = await weekCard.boundingBox();
      expect(weekCardBox?.y ?? 0).toBeGreaterThan((dayBox?.y ?? 0) + (dayBox?.height ?? 0) - 1);
      expect(weekCardBox?.width ?? 0).toBeGreaterThan(330);
      await expect(weekCard.locator("[data-week-total-card]")).toHaveText("3:30");
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await expectLook();
      await page.screenshot({ path: `e2e/report/month-phone/month-390-${mode}.png`, fullPage: true });
    });
  }

  // Tapping a day far down the page brings the day panel back up into view.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await cell(page, "2026-03-17").click();
  await expect(page.getByRole("region", { name: "Tuesday, March 17", exact: true })).toBeInViewport();
});

test("#1325: on a phone an open entry stays inside the list's card, and the names are whole", async ({
  page,
  isPhone,
}) => {
  test.skip(!isPhone, "phone layout");
  await startFreshAccount(page, "Acme");
  const { id: clientId } = await firstClient(page);
  const project = await trpc<{ id: string }>(page, "project.create", {
    clientId,
    name: "Website redesign",
    hourlyRate: 0,
  });
  for (const [date, note] of [
    ["2026-03-16", "Kickoff"],
    ["2026-03-17", "Build"],
    ["2026-03-17", "Review"],
  ]) {
    await trpc(page, "entry.create", { projectId: project.id, date, minutes: 90, note });
  }

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const mode of ["light", "dark"] as const) {
      await test.step(`${width} px, ${mode}`, async () => {
        await page.goto(MARCH_LIST);
        await setTheme(page, mode);
        const card = allEntries(page);
        const shot = (state: "closed" | "open") =>
          page.screenshot({ path: `e2e/report/month-phone/list-${width}-${mode}-${state}.png`, fullPage: true });

        const names = card.getByText("Website redesign", { exact: true });
        await expect(names).toHaveCount(3);
        for (const name of await names.all()) {
          const size = await name.evaluate((el) => ({ shown: el.clientWidth, needed: el.scrollWidth }));
          expect(size.shown).toBeGreaterThan(0);
          expect(size.needed).toBeLessThanOrEqual(size.shown);
        }

        const { dateButton, firstRow } = march17(card);
        const dateBox = await dateButton.boundingBox();
        const rowBox = await firstRow.boundingBox();
        expect(dateBox?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect((dateBox?.y ?? 0) + (dateBox?.height ?? 0)).toBeLessThanOrEqual(rowBox?.y ?? 0);
        expect(Math.abs((dateBox?.x ?? 0) - (rowBox?.x ?? 0))).toBeLessThanOrEqual(1);
        await shot("closed");

        const row = await openEntryEdit(card);
        await expect(card.getByLabel("Time", { exact: true })).toBeFocused();
        await expectFormsInside(card);
        await row.getByRole("button", { name: "Cancel" }).click();

        await card.getByRole("button", { name: "Edit Tuesday, March 17", exact: true }).click();
        await expect(card.getByLabel("Day", { exact: true })).toHaveCount(2);
        await expectFormsInside(card);
        await shot("open");
        await card.getByRole("button", { name: "Stop editing Tuesday, March 17", exact: true }).click();
        await expect(card.getByLabel("Day", { exact: true })).toHaveCount(0);

        await card.getByRole("button", { name: "By project", exact: true }).click();
        await openEntryEdit(card);
        await expect(card.getByLabel("Time", { exact: true })).toBeFocused();
        await expectFormsInside(card);
      });
    }
  }
});

test("on a wide screen the calendar is left of the day", async ({ page, isPhone }) => {
  test.skip(isPhone, "wide layout");
  await page.setViewportSize({ width: 1440, height: 900 });
  await startFreshAccount(page, "Acme");
  const { projects } = await firstClient(page);
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-16", minutes: 90, note: "Kickoff" });
  await trpc(page, "entry.create", { projectId: projects[0].id, date: "2026-03-17", minutes: 120, note: "Build" });
  await page.goto(MARCH);
  const calendar = await page.getByRole("region", { name: "Calendar", exact: true }).boundingBox();
  const day = await page.getByRole("region", { name: "Monday, March 16", exact: true }).boundingBox();
  expect((calendar?.x ?? 0) + (calendar?.width ?? 0)).toBeLessThanOrEqual(day?.x ?? 0);
  await page.screenshot({ path: "e2e/report/month-phone/month-1440.png", fullPage: true });

  // In the month's list the date stays a leaf at the left of the day's entries (issue 1325).
  for (const width of [1440, 640]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(MARCH_LIST);
    const { dateButton, firstRow } = march17(allEntries(page));
    await expect(dateButton).toBeVisible();
    await expect(firstRow).toBeVisible();
    const dateBox = await dateButton.boundingBox();
    const rowBox = await firstRow.boundingBox();
    expect((dateBox?.x ?? 0) + (dateBox?.width ?? 0)).toBeLessThanOrEqual(rowBox?.x ?? 0);
  }
});
