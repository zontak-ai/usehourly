import type { Page } from "@playwright/test";

import { expect, setTheme, signUpByApi, startDemo, test, trpc } from "./helpers";

/**
 * Totals (issue 828): This month, This year, All time and Tax year, on a desktop (1440 wide) and a phone (390 wide). The
 * time and invoices are those of src/__tests__/helpers/totals-world.ts without its non-billable day, made through the
 * API, with the clock pinned to Thursday, October 15, 2026.
 */
const TODAY = "2026-10-15";

const period = (page: Page) => page.getByRole("group", { name: "Period" });
const choice = (page: Page, name: string) => period(page).getByRole("button", { name, exact: true });
const sections = (page: Page) => page.getByRole("navigation", { name: "Year summary sections" });
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const menuTotals = (page: Page) =>
  page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: "Totals" });

const VIEWS = [
  { id: "month", label: "This month", figures: ["5:40", "$436.67", "$150.00", "$200.00"] },
  { id: "year", label: "This year", figures: ["6:40", "$536.67", "$150.00", "$200.00"] },
  { id: "all", label: "All time", figures: ["10:00", "$736.67", "$350.00", "$200.00"] },
] as const;

async function seed(page: Page) {
  await signUpByApi(page);
  const client = (name: string) => trpc<{ id: string }>(page, "clients.create", { name });
  const project = (clientId: string, name: string, hourlyRate: number, billable = true) =>
    trpc<{ id: string }>(page, "project.create", { clientId, name, hourlyRate, billable });
  const log = (projectId: string, date: string, minutes: number) =>
    trpc(page, "entry.create", { projectId, date, minutes, note: "" });
  /** An invoice for one day only, so it takes just that day's time. */
  const invoice = async (clientId: string, date: string, number: string, paidDate?: string) => {
    const made = await trpc<{ id: string }>(page, "invoice.create", {
      clientId,
      from: date,
      to: date,
      issueDate: date,
      number,
    });
    if (paidDate) await trpc(page, "invoice.markPaid", { id: made.id, paidDate });
  };

  const acme = (await client("Acme")).id;
  const birch = (await client("Birch")).id;
  const website = (await project(acme, "Website", 10000)).id;
  const support = (await project(acme, "Support", 10000, false)).id;
  const logo = (await project(birch, "Logo", 6000)).id;

  await log(website, "2026-10-03", 120);
  await invoice(acme, "2026-10-03", "E2E-1");
  await log(website, "2026-10-10", 90);
  await invoice(acme, "2026-10-10", "E2E-2", "2026-10-12");
  await log(website, "2026-10-14", 25);
  await log(website, "2026-03-02", 60);
  await log(support, "2026-10-05", 60);
  await log(logo, "2026-10-12", 45);
  await log(logo, "2025-06-10", 200);
  await invoice(birch, "2025-06-10", "E2E-3", "2025-07-01");

  await page.clock.install({ time: new Date(`${TODAY}T10:00:00`) });
}

async function expectFigures(page: Page, figures: readonly string[]) {
  const card = page.getByRole("region", { name: /^Totals for / });
  await expect(card.locator("dt")).toHaveText(["Hours", "Earned", "Paid", "Unpaid"]);
  await expect(card.locator("dd:nth-of-type(1)")).toHaveText([...figures]);
}

test("each period shows its figures, the address keeps the choice, and every view fits", async ({
  page,
  isPhone,
  audit,
}) => {
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await seed(page);
  await page.goto("/dashboard/report");
  await expect(heading(page, "Totals")).toBeVisible();
  await expect(choice(page, "This month")).toHaveAttribute("aria-pressed", "true");

  for (const view of VIEWS) {
    await test.step(`${view.label}: figures, address and reload`, async () => {
      await choice(page, view.label).click();
      // This month is already open on the bare address, so pressing it writes nothing.
      const address = view.id === "month" ? /\/dashboard\/report$/ : new RegExp(`\\?period=${view.id}$`);
      await expect(page).toHaveURL(address);
      await expectFigures(page, view.figures);
      await page.reload();
      await expect(choice(page, view.label)).toHaveAttribute("aria-pressed", "true");
      await expectFigures(page, view.figures);
    });
  }

  await test.step("an emailed link opens that tax year, with its Excel file", async () => {
    await page.goto("/dashboard/report?year=2025");
    await expect(heading(page, "Year summary · 2025")).toBeVisible();
    await expect(choice(page, "Tax year")).toHaveAttribute("aria-pressed", "true");
    const row = sections(page).getByRole("link", { name: /^Your year/ });
    // Desktop shows the figures beside the list; a phone shows the list first. The row has them on both.
    await expect(row).toContainText("$200.00");
    await expect(row).toContainText("received");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export Excel" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("usehourly-annual-report-2025.xlsx");
  });

  for (const view of ["month", "year", "all", "tax"]) {
    await page.goto(`/dashboard/report?period=${view}`);
    await expect(heading(page, view === "tax" ? /^Year summary · \d{4}$/ : "Totals")).toBeVisible();
    if (view === "tax") await expect(sections(page)).toBeVisible();
    else await expect(page.getByRole("region", { name: /^Totals for / })).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await setTheme(page, theme);
      await audit(`totals-${view}-${theme}`);
    }
    for (const segment of await period(page).getByRole("button").all()) {
      expect(await segment.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      if (isPhone) expect((await segment.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
  }
});

test("Totals in the menu opens This month, also from an open tax year section", async ({ page, isPhone }) => {
  await startDemo(page);
  const expectThisMonth = async () => {
    await expect(heading(page, "Totals")).toBeVisible();
    await expect(choice(page, "This month")).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/\/dashboard\/report$/);
  };

  await page.goto("/dashboard/report?period=tax");
  await sections(page)
    .getByRole("link", { name: /^Clients and projects/ })
    .click();
  await expect(page.getByRole("heading", { level: 2, name: "Clients and projects" })).toBeVisible();
  await menuTotals(page).click();
  await expectThisMonth();

  if (isPhone) return;
  // Account's #invoices is also the name of a tax year section, and it is still in the address when Totals is drawn.
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: /Search pages, settings/ }).fill("currency");
  await page.getByRole("option", { name: /^Currency/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/account#invoices$/);
  await menuTotals(page).click();
  await expectThisMonth();
});

test("a phone goes back from an old section link to the list of sections", async ({ page, isPhone }) => {
  test.skip(!isPhone, "a wide screen shows the list beside the section");
  await startDemo(page);
  await page.goto("/dashboard/report#clients");
  await expect(page).toHaveURL(/\/dashboard\/report\?period=tax#clients$/);
  await page.getByRole("link", { name: "Year summary", exact: true }).click(); // the phone's "‹ Year summary"
  await expect(page).toHaveURL(/\/dashboard\/report\?period=tax$/);
  await expect(sections(page)).toBeVisible();
  await expect(choice(page, "Tax year")).toHaveAttribute("aria-pressed", "true");
});
