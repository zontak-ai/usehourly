import type { Locator, Page } from "@playwright/test";

import {
  addEntries,
  boxOf,
  dayEntries,
  dayTotal,
  expect,
  expectHeaderFits,
  firstClient,
  openAllEntries,
  PHONE_SIZES,
  pastTimerLock,
  setTheme,
  startFreshAccount,
  test,
  today,
  trpc,
} from "./helpers";

test("the timer strip: Start runs it, Stop saves at once with Undo and Resume (#218)", async ({ page, shot }) => {
  await startFreshAccount(page, "Acme");
  const watch = page.getByRole("region", { name: "Timer" });
  await expect(watch).toBeVisible();
  await expect(watch.getByRole("button", { name: /Start\s+timer/ })).toBeVisible(); // idle: one Start button
  await shot("today-idle");

  await watch.getByRole("button", { name: /Start\s+timer/ }).click();
  await expect(watch.getByRole("button", { name: /Stop\s+timer/ })).toBeVisible();
  await expect(watch.getByRole("button", { name: /Stop\s+timer/ })).toHaveAttribute(
    "title",
    "Stop the timer on General",
  );
  await expect(watch.getByRole("timer")).toHaveAttribute("aria-label", /^Timer 0:0\d:\d\d$/); // the running time
  await expect(watch.getByRole("timer")).toHaveAttribute("aria-label", /^Timer 0:00:0[2-9]$/);
  await shot("timer-running");
  await expect(page).toHaveTitle(/⏱ \d+:\d\d:\d\d · General/); // the tab shows it too
  await expect(page.getByRole("button", { name: /Start\s+timer/ })).toHaveCount(0); // one timer, no rival button

  // Stop: the time is saved at once and the strip says so, with Undo, Resume and Done. Resume carries on with the same entry.
  // (No wait for the press lock here: it ran out while the timer counted to two seconds.)
  await watch.getByRole("button", { name: /Stop\s+timer/ }).click();
  await expect(watch.getByRole("group", { name: /Saved time/ })).toBeVisible();
  await expect(watch).toContainText(/Saved 0:01 · General/); // a stop rounds up to at least a minute
  await expect(watch.getByRole("button", { name: /Add to\s+timesheet/ })).toHaveCount(0); // nothing left to "add"
  for (const name of [/Resume\s+timer/, /^Undo$/, /^Done$/])
    await expect(watch.getByRole("button", { name })).toBeVisible();
  // A quiet pause after work: the pond opens in a new tab, so the timesheet stays open.
  const pond = watch.getByRole("link", { name: /Visit the pond/ });
  await expect(pond).toHaveAttribute("href", "https://quiet.zontakllc.com/pond/");
  await expect(pond).toHaveAttribute("target", "_blank");
  await expect(dayEntries(page)).toHaveCount(1); // already saved as an entry
  await pastTimerLock(page); // the choices are locked for a moment after they appear
  await watch.getByRole("button", { name: /Resume\s+timer/ }).click();
  await expect(watch.getByRole("button", { name: /Stop\s+timer/ })).toBeVisible();
  await expect(dayEntries(page)).toHaveCount(1); // the same entry, not a second one

  // Stop again and Undo: nothing is kept.
  await pastTimerLock(page);
  await watch.getByRole("button", { name: /Stop\s+timer/ }).click();
  await expect(watch.getByRole("group", { name: /Saved time/ })).toBeVisible();
  await pastTimerLock(page); // the choices are locked for a moment after they appear
  await watch.getByRole("button", { name: /^Undo$/ }).click();
  await expect(page.getByText("Undone. Nothing was saved.")).toBeVisible();
  await expect(dayEntries(page)).toHaveCount(0);
  await expect(watch.getByRole("button", { name: /Start\s+timer/ })).toBeVisible();
  await expect(watch.getByRole("button", { name: /Start\s+timer/ })).toBeVisible(); // idle: one Start button
});

test("Stop keeps the time as an entry; Done gets the timer ready again", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const watch = page.getByRole("region", { name: "Timer" });
  await watch.getByRole("button", { name: /Start\s+timer/ }).click();
  await pastTimerLock(page);
  await watch.getByRole("button", { name: /Stop\s+timer/ }).click();
  await expect(watch.getByRole("group", { name: /Saved time/ })).toBeVisible();
  // Already in the entries before anything else is pressed: Stop saves it.
  await expect(dayEntries(page)).toHaveCount(1);
  await expect(dayTotal(page)).toContainText("0:01"); // a stop rounds up to at least a minute
  await pastTimerLock(page); // the choices are locked for a moment after they appear
  await watch.getByRole("button", { name: /^Done$/ }).click();
  await expect(watch.getByRole("button", { name: /Start\s+timer/ })).toBeVisible();
  await expect(dayEntries(page)).toHaveCount(1); // Done keeps it
});

test("a double click on Start starts the timer and does not stop it again (found 2026-10-23)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const watch = page.getByRole("region", { name: "Timer" });
  await watch.getByRole("button", { name: /Start\s+timer/ }).dblclick();
  await expect(watch.getByRole("button", { name: /Stop\s+timer/ })).toBeVisible();
  await pastTimerLock(page); // a wrong stop by the second click would show by now, and Stop below must be past the lock
  // still running, and nothing was stopped by the second click
  await expect(watch.getByRole("button", { name: /Stop\s+timer/ })).toBeVisible();
  await expect(watch.getByRole("group", { name: /Saved time/ })).toHaveCount(0);
  // the only entry is the running timer itself: the second click did not stop it and save a short one
  await expect(dayEntries(page)).toHaveCount(1);
  // and a double click on Stop stops once and offers the choices, without starting a new timer
  await watch.getByRole("button", { name: /Stop\s+timer/ }).dblclick();
  await expect(watch.getByRole("button", { name: /Resume\s+timer/ })).toBeVisible();
  await page.waitForTimeout(500); // nothing to wait for: a wrong restart by the second click would show by now
  await expect(watch.getByRole("button", { name: /Resume\s+timer/ })).toBeVisible();
  await expect(watch.getByRole("button", { name: /Stop\s+timer/ })).toHaveCount(0);
});

// Issue 1324: the timer after a stop elsewhere, on a phone, on the next page, and its two correction buttons.

const timerRegion = (page: Page) => page.getByRole("region", { name: "Timer", exact: true });
const startButton = (page: Page) => timerRegion(page).getByRole("button", { name: "Start timer" });
const stopButton = (page: Page) => timerRegion(page).getByRole("button", { name: "Stop timer" });
const RUNNING_TITLE = /^⏱ \d+:\d\d:\d\d · General · UseHourly$/;

/**
 * Starts a timer in this tab, then stops it in a second tab of the same person. This tab still shows the clock: it
 * loaded less than a minute ago, so it does not ask the server again by itself.
 */
async function startHereStopInAnotherTab(page: Page) {
  await startFreshAccount(page, "Acme");
  await startButton(page).click();
  await expect(stopButton(page)).toBeVisible();
  const other = await page.context().newPage();
  await other.goto("/dashboard/month");
  await stopButton(other).click();
  await expect(timerRegion(other).getByRole("group", { name: /Saved time/ })).toBeVisible();
  await other.close();
  await expect(stopButton(page)).toBeVisible();
  await pastTimerLock(page); // the Start above locked this tab's buttons for a moment
}

async function expectTimerEndedHere(page: Page) {
  await expect(page.getByText("No timer is running.")).toBeVisible();
  await expect(timerRegion(page).getByRole("timer")).toHaveCount(0);
  await expect(stopButton(page)).toHaveCount(0);
  await expect(startButton(page)).toBeVisible();
}

test("Stop after a stop in another tab ends the clock here too (#1324)", async ({ page }) => {
  await startHereStopInAnotherTab(page);
  await stopButton(page).click();
  await expectTimerEndedHere(page);
  await expect(dayEntries(page)).toHaveCount(1);
  await expect(dayTotal(page)).toContainText("0:01");
});

test("Started earlier after a stop in another tab ends the clock here too (#1324)", async ({ page }) => {
  // The choice is offered only while the earlier start is still today.
  const minutesIntoDay = await page.evaluate(() => new Date().getHours() * 60 + new Date().getMinutes());
  test.skip(minutesIntoDay < 16, "15 minutes earlier is yesterday this soon after midnight");
  await startHereStopInAnotherTab(page);
  await timerRegion(page).getByRole("button", { name: "Started 15 min earlier" }).click();
  await expectTimerEndedHere(page);
});

const topBar = (page: Page) =>
  page.locator("header").filter({ has: page.getByRole("navigation", { name: "Main pages" }) });

/**
 * A phone with five entries today, scrolled so that Start timer is just below the header and the time box of the form is
 * above the window. From the top of the page the whole form can fit in the window, and the clock would be in view anyway.
 */
async function phoneScrolledToStart(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await startFreshAccount(page, "Acme");
  await addEntries(page, today(), 5);
  await page.goto("/dashboard/month");
  await expect(dayEntries(page)).toHaveCount(5);
  await expect(startButton(page)).toBeEnabled();
  // Retried: a late part of the page above the form can still move it down after a scroll.
  await expect(async () => {
    const header = await topBar(page).boundingBox();
    const headerBottom = (header?.y ?? 0) + (header?.height ?? 0);
    await startButton(page).evaluate((button, top) => {
      window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
    }, headerBottom + 8);
    await expect(startButton(page)).toBeInViewport({ ratio: 1, timeout: 1000 });
    const timeBox = await page.getByLabel("Time to add").boundingBox();
    expect(timeBox && timeBox.y + timeBox.height).toBeLessThanOrEqual(0);
  }).toPass();
}

test("on a phone, Start timer brings the clock and Stop timer into view (#1324)", async ({ page }) => {
  await phoneScrolledToStart(page);
  await startButton(page).click();
  const menu = page.getByRole("navigation", { name: "Main pages" });
  for (const part of [timerRegion(page).getByRole("timer"), stopButton(page)]) {
    await expect(part).toBeInViewport({ ratio: 1 });
    // In the window is not enough: the header and the bottom menu cover its edges.
    await expect
      .poll(async () => {
        const [box, header, bottom] = await Promise.all([
          part.boundingBox(),
          topBar(page).boundingBox(),
          menu.boundingBox(),
        ]);
        return !!box && !!header && !!bottom && box.y >= header.y + header.height && box.y + box.height <= bottom.y;
      })
      .toBe(true);
  }
});

for (const { motion, behavior } of [
  { motion: "reduce", behavior: "auto" },
  { motion: "no-preference", behavior: "smooth" },
] as const) {
  test(`with reduced motion "${motion}", the scroll after Start is "${behavior}" (#1324)`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    await page.addInitScript(() => {
      const scrolls: unknown[] = [];
      (window as unknown as { e2eTimerScrolls: unknown[] }).e2eTimerScrolls = scrolls;
      const real = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (options) {
        if (this.querySelector('[role="timer"]')) scrolls.push(options);
        real.call(this, options);
      };
    });
    await phoneScrolledToStart(page);
    await startButton(page).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { e2eTimerScrolls: unknown[] }).e2eTimerScrolls))
      .toEqual([{ block: "nearest", behavior }]);
  });
}

test("Start timer does not move a page that already shows the whole form (#1324)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1600 });
  await startFreshAccount(page, "Acme");
  await expect(startButton(page)).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await startButton(page).click();
  await expect(stopButton(page)).toBeVisible();
  await page.waitForTimeout(500); // nothing to wait for: a wrong scroll fires no event and would show by now
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("the next page keeps its own title while a timer runs (#1324)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await startButton(page).click();
  await expect(page).toHaveTitle(RUNNING_TITLE);
  await page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: "Clients" }).click();
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Clients · UseHourly");
  await page.waitForTimeout(1200); // a wrong title written by the old page fires no event
  expect(await page.title()).toBe("Clients · UseHourly");
});

test("Stop gives the title back also for a project name with two spaces (#1324)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const [project] = (await firstClient(page)).projects;
  await trpc(page, "project.update", { id: project.id, name: "Web  design" });
  await page.goto("/dashboard/month");
  await expect(timerRegion(page)).toContainText("design");
  await startButton(page).click();
  await expect(page).toHaveTitle(/^⏱ \d+:\d\d:\d\d · Web design · UseHourly$/);
  await pastTimerLock(page);
  await stopButton(page).click();
  await expect(page).toHaveTitle("Time · UseHourly");
});

test("Stop on another day gives the title back (#1324)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const [project] = (await firstClient(page)).projects;
  await trpc(page, "entry.start", { projectId: project.id, date: today(), note: "" });
  await page.goto("/dashboard/month?date=2026-01-15");
  const bar = page.getByRole("region", { name: "Timer running" });
  await expect(bar).toBeVisible();
  await expect(page).toHaveTitle(RUNNING_TITLE);
  await bar.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("region", { name: "Timer stopped" })).toBeVisible();
  await expect(page).toHaveTitle("Time · UseHourly");
});

test("after Stop, the buttons −5 min and +5 min say what they do (#1324)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await startButton(page).click();
  await pastTimerLock(page);
  await stopButton(page).click();
  const watch = timerRegion(page);
  const minus = watch.getByRole("button", { name: "−5 min", exact: true });
  const plus = watch.getByRole("button", { name: "+5 min", exact: true });
  await expect(minus).toHaveText("−5 min");
  await expect(plus).toHaveText("+5 min");
  await expect(watch).toContainText("Saved 0:01");
  await plus.click();
  await expect(watch).toContainText("Saved 0:06");
  await minus.click();
  await expect(watch).toContainText("Saved 0:01");
  await expect(minus).toBeDisabled();
});

// Issue 1333: the running timer in the top bar of every signed-in page.

const topClock = (page: Page) => topBar(page).getByRole("timer");
const topStop = (page: Page) => topBar(page).getByRole("button", { name: "Stop timer" });
const topClockLink = (page: Page) => topBar(page).getByRole("link", { name: /Timer running/ });

async function openTab(page: Page, name: "Time" | "Clients") {
  await page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name }).click();
  await expect(page).toHaveURL(name === "Time" ? /\/dashboard\/month/ : /\/dashboard\/clients/);
}

async function expectNoOverlapInARow(parts: Locator[]) {
  const boxes = (await Promise.all(parts.map(boxOf))).sort((left, right) => left.x - right.x);
  for (const [index, box] of boxes.entries()) {
    const before = boxes[index - 1];
    if (before) expect(box.x).toBeGreaterThanOrEqual(before.x + before.width - 0.5);
  }
}

for (const size of [...PHONE_SIZES, { width: 1440, height: 900 }]) {
  test(`at ${size.width} px, a running timer shows with Stop in the top bar of Clients (issue 1333)`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await startFreshAccount(page, "Acme");
    await openTab(page, "Clients");
    await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
    await expect(topClock(page)).toHaveCount(0);
    const plainHeight = (await boxOf(topBar(page))).height;

    await openTab(page, "Time");
    await startButton(page).click();
    await expect(stopButton(page)).toBeVisible();
    await openTab(page, "Clients");
    await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();

    for (const mode of ["light", "dark"] as const) {
      await setTheme(page, mode);
      await expect(topClock(page)).toBeInViewport({ ratio: 1 });
      await expect(topStop(page)).toBeInViewport({ ratio: 1 });
      expect((await boxOf(topBar(page))).height).toBeCloseTo(plainHeight, 0);
      await expectHeaderFits(topBar(page), size.width);
      await expectNoOverlapInARow([
        topBar(page).getByRole("link", { name: "UseHourly", exact: true }),
        topClockLink(page),
        topStop(page),
        topBar(page).getByRole("button", { name: "Search" }).locator("visible=true"),
        topBar(page).getByRole("button", { name: "Dark mode" }),
        topBar(page).getByRole("button", { name: /^Account menu for/ }),
      ]);
    }

    await topStop(page).click();
    await expect(topClock(page)).toHaveCount(0);
    await expect(page.getByText("Saved 0:01 · General · Acme")).toBeVisible();
    await openTab(page, "Time");
    await expect(dayEntries(page)).toHaveCount(1);
    await expect(startButton(page)).toBeVisible();
  });
}

test("at 360 px, a long project name is cut and a run of over 10 hours is not (issue 1333)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await startFreshAccount(page, "Acme");
  const [project] = (await firstClient(page)).projects;
  const longName = "Portal redesign ".repeat(4).slice(0, 60);
  await trpc(page, "project.update", { id: project.id, name: longName });
  await page.goto("/dashboard/clients");
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
  const plainHeight = (await boxOf(topBar(page))).height;

  await trpc(page, "entry.start", { projectId: project.id, date: today(), note: "" });
  // Only the browser's clock moves ahead: the server's start time stays as it is.
  await page.clock.setFixedTime(new Date(Date.now() + 11 * 60 * 60_000));
  await page.reload();
  await expect(topClock(page)).toHaveText(/^1[01]:\d\d:\d\d$/);

  const isCut = (part: Locator) => part.evaluate((element) => element.scrollWidth > element.clientWidth);
  expect(await isCut(topClockLink(page).getByText(longName, { exact: true }))).toBe(true);
  expect(await isCut(topClock(page))).toBe(false);
  expect((await boxOf(topBar(page))).height).toBeCloseTo(plainHeight, 0);
  await expectHeaderFits(topBar(page), 360);
  await expectNoOverlapInARow([topClock(page), topStop(page)]);
});

test("on Time only one clock shows, and the Month view uses the top bar's (issue 1333)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const visibleClocks = page.getByRole("timer").locator("visible=true");
  await startButton(page).click();
  await expect(timerRegion(page).getByRole("timer")).toBeVisible();
  await expect(visibleClocks).toHaveCount(1);

  await page.goto("/dashboard/month?date=2026-01-15");
  await expect(page.getByRole("region", { name: "Timer running" }).getByRole("timer")).toBeVisible();
  await expect(visibleClocks).toHaveCount(1);

  await page.goto("/dashboard/month");
  await expect(stopButton(page)).toBeVisible();
  await openAllEntries(page);
  await expect(topClock(page)).toBeVisible();
  await expect(visibleClocks).toHaveCount(1);
});

test("the clock in the top bar opens Time, which shows its own strip (issue 1333)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await startButton(page).click();
  await expect(stopButton(page)).toBeVisible();
  await openTab(page, "Clients");
  await topClockLink(page).click();
  await expect(page).toHaveURL(/\/dashboard\/month/);
  await expect(stopButton(page)).toBeVisible();
  await expect(page.locator("[data-topbar-timer]")).toBeHidden();
});

test("Stop in the top bar after a stop in another tab ends that clock too (issue 1333)", async ({ page }) => {
  await startHereStopInAnotherTab(page);
  await openTab(page, "Clients");
  await topStop(page).click();
  await expect(page.getByText("No timer is running.")).toBeVisible();
  await expect(topClock(page)).toHaveCount(0);
  await expect(topStop(page)).toHaveCount(0);
});

test("Help shows the clock of a running timer to a signed-in person (issue 1333)", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  const [project] = (await firstClient(page)).projects;
  await trpc(page, "entry.start", { projectId: project.id, date: today(), note: "" });
  // Help's top bar holds no tabs, so it is found by its light/dark switch.
  const header = page.locator("header").filter({ has: page.getByRole("button", { name: "Dark mode" }) });
  for (const size of PHONE_SIZES) {
    await page.setViewportSize(size);
    await page.goto("/help");
    await expect(header.getByRole("timer")).toBeInViewport({ ratio: 1 });
    await expect(header.getByRole("button", { name: "Stop timer" })).toBeInViewport({ ratio: 1 });
    await expectHeaderFits(header, size.width);
  }
});
