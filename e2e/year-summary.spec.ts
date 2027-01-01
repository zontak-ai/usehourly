import {
  expect,
  logTimeWithToken,
  seedPaidDayOf2025,
  setTheme,
  signUpReady,
  startDemo,
  test,
  today,
  trpc,
  YEAR_REPORT_CLOCK_DAYS,
} from "./helpers";

for (const clockDay of YEAR_REPORT_CLOCK_DAYS) {
  test(`the year summary hides empty months until asked, writes empties as dashes, and is compact on a phone (browser clock ${clockDay})`, async ({
    page,
  }, info) => {
    await seedPaidDayOf2025(page, clockDay);
    await page.goto("/dashboard/report?year=2025#months");

    const months = page.getByRole("region", { name: "By month" });
    await expect(months).toBeVisible();
    const visibleRows = () =>
      info.project.name === "phone" ? months.locator("ul.sm\\:hidden > li") : months.locator("tbody tr");

    // Only June 2025 has time and a payment: the other months are hidden behind a button.
    const folded = await visibleRows().count();
    expect(folded).toBeLessThan(12);
    const showAll = months.getByRole("button", { name: /^Show all 12 months/ });
    await expect(showAll).toBeVisible();
    await showAll.click();
    await expect(visibleRows()).toHaveCount(info.project.name === "phone" ? 13 : 12); // a phone also lists the Total row
    await months.getByRole("button", { name: "Show only months with activity" }).click();
    await expect(visibleRows()).toHaveCount(folded);

    // an empty figure is a dash everywhere, never "0.00 h" in one table and "–" in another
    await page.goto("/dashboard/report?year=2025#quarters");
    const quarters = page.getByRole("region", { name: "By quarter" });
    await expect(quarters).toBeVisible();
    await expect(quarters).not.toContainText("0.00 h");
    await expect(quarters).not.toContainText("$0.00");

    if (info.project.name === "phone") {
      await page.goto("/dashboard/report?year=2025#months");
      // two lines per row on a phone: the month and what it earned, the rest in one muted line (no "Hours / Billable" label lists)
      await expect(months.getByText("Billable", { exact: true }).locator("visible=true")).toHaveCount(0);
      await expect(months.locator("ul.sm\\:hidden > li").first().locator("p").nth(1)).toContainText("worked");
    }
  });
}

test("?year= opens that year (the emailed summary's button), and a year in the future falls back to this one", async ({
  page,
}) => {
  await startDemo(page);
  const thisYear = new Date().getFullYear();
  await page.goto(`/dashboard/report?year=${thisYear - 1}`);
  await expect(page.getByRole("heading", { name: `Year summary · ${thisYear - 1}` })).toBeVisible();
  await page.goto(`/dashboard/report?year=${thisYear + 5}`);
  await expect(page.getByRole("heading", { name: `Year summary · ${thisYear}` })).toBeVisible();
});

test('the stepper shows the year, "This year" names the period only, and "Back to" returns', async ({
  page,
  audit,
  isPhone,
}) => {
  const screenWidth = isPhone ? 390 : 1440;
  await page.setViewportSize({ width: screenWidth, height: isPhone ? 844 : 900 });
  await startDemo(page);
  await page.goto("/dashboard/report?period=tax");
  const thisYear = new Date().getFullYear();
  const heading = (year: number) => page.getByRole("heading", { level: 1, name: `Year summary · ${year}` });
  const previous = page.getByRole("button", { name: "Previous year" });
  const stepperLabel = previous.locator("xpath=following-sibling::span");
  const back = page.getByRole("button", { name: `Back to ${thisYear}` });

  await expect(heading(thisYear)).toBeVisible();
  await expect(page.getByRole("button", { name: "This year", exact: true })).toHaveCount(1);
  await expect(stepperLabel).toHaveText(String(thisYear));
  await expect(back).toHaveCount(0);

  await previous.click();
  await expect(heading(thisYear - 1)).toBeVisible();
  await expect(stepperLabel).toHaveText(String(thisYear - 1));
  // Both arrows and the way back are whole: none is cut off by its box or by the screen.
  for (const control of [previous, page.getByRole("button", { name: "Next year" }), back]) {
    await expect(control).toBeInViewport({ ratio: 0.99 });
  }
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await audit(`year-summary-last-year-${theme}`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(screenWidth);

  await back.click();
  await expect(heading(thisYear)).toBeVisible();
  await expect(back).toHaveCount(0);
});

test("rendered in the browser only, the page keeps its tab title and passes the page checks", async ({
  page,
  audit,
  a11y,
}) => {
  await startDemo(page);
  await page.goto("/dashboard/report?period=tax");
  await expect(page.getByRole("heading", { level: 1, name: /^Year summary · \d{4}$/ })).toBeVisible();
  await expect(page).toHaveTitle("Totals · UseHourly");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await audit("year-summary");
  await a11y("year-summary");
});

test("a year with only an agent's draft says how much time waits and leads to the Inbox", async ({ page, audit }) => {
  await signUpReady(page);
  const { token } = await trpc<{ token: string }>(page, "account.createApiToken", {
    name: "Claude",
    access: "write",
    expires: "never",
  });
  const date = today();
  await logTimeWithToken(page, { token, project: "Shared Co / General", date, minutes: 225 });

  await page.goto("/dashboard/report?period=tax");
  const card = `No approved time in ${date.slice(0, 4)} yet. 3:45 is waiting in your Inbox.`;
  await expect(page.getByText(card)).toBeVisible();
  await audit("year-summary-drafts-waiting");

  await page.getByRole("link", { name: "3:45 is waiting in your Inbox" }).click();
  await expect(page).toHaveURL(/\/dashboard\/inbox/);
});
