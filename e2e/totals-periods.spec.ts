import type { Download, Locator, Page } from "@playwright/test";
import ExcelJS from "exceljs";

import { expect, setTheme, signUpByApi, sql, startDemo, test, trpc } from "./helpers";

/**
 * Totals (issues 828 and 829): This month, This year, All time and Tax year, on a desktop (1440 wide) and a phone (390
 * wide), with one line per client under the figures: its bar's widths, opening its projects, and fifty clients on a
 * phone. The time and invoices are those of src/__tests__/helpers/totals-world.ts without its non-billable day, made
 * through the API, with the clock pinned to Thursday, October 15, 2026.
 */
const TODAY = "2026-10-15";

const period = (page: Page) => page.getByRole("group", { name: "Period" });
const choice = (page: Page, name: string) => period(page).getByRole("button", { name, exact: true });
const sections = (page: Page) => page.getByRole("navigation", { name: "Year summary sections" });
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name });
const menuTotals = (page: Page) =>
  page.getByRole("navigation", { name: "Main pages" }).getByRole("link", { name: "Totals" });

/** A line's name, time and the three parts of its earned amount, in cents. */
type Line = { name: string; time: string; paid: number; unpaid: number; notInvoiced: number };

const ACME_YEAR: Line = { name: "Acme", time: "5:55", paid: 15000, unpaid: 20000, notInvoiced: 14167 };
const BIRCH_SHORT: Line = { name: "Birch", time: "0:45", paid: 0, unpaid: 0, notInvoiced: 4500 };

const VIEWS = [
  {
    id: "month",
    label: "This month",
    figures: ["5:40", "$436.67", "$150.00", "$200.00"],
    lines: [{ name: "Acme", time: "4:55", paid: 15000, unpaid: 20000, notInvoiced: 4167 }, BIRCH_SHORT],
  },
  {
    id: "year",
    label: "This year",
    figures: ["6:40", "$536.67", "$150.00", "$200.00"],
    lines: [ACME_YEAR, BIRCH_SHORT],
  },
  {
    id: "all",
    label: "All time",
    figures: ["10:00", "$736.67", "$350.00", "$200.00"],
    lines: [ACME_YEAR, { name: "Birch", time: "4:05", paid: 20000, unpaid: 0, notInvoiced: 4500 }],
  },
] as const;

const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A line's text, with the words a screen reader gets. */
const lineText = ({ name, time, paid, unpaid, notInvoiced }: Line) =>
  `${name}, ${time} hours, ${dollars(paid + unpaid + notInvoiced)} earned, ` +
  `${dollars(paid)} paid, ${dollars(unpaid)} unpaid, ${dollars(notInvoiced)} not invoiced`;

const clientsCard = (page: Page) => page.getByRole("region", { name: "Clients", exact: true });
const clientLine = (page: Page, name: string) =>
  clientsCard(page).getByRole("button", { name: new RegExp(`^${name}`) });

async function setWidth(page: Page, isPhone: boolean) {
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
}

/** The bar's coloured parts are as wide as their share of earned, within 3 pixels; a part of zero is not drawn. */
async function expectBar(line: Locator, amounts: Line) {
  const parts = (["paid", "unpaid", "notInvoiced"] as const).filter((part) => amounts[part] > 0);
  await expect(line.locator("[data-part]")).toHaveCount(parts.length);
  const track = (await line.locator('[data-cell="bar"] > [aria-hidden="true"]').boundingBox())?.width ?? 0;
  expect(track).toBeGreaterThan(0);
  const earned = amounts.paid + amounts.unpaid + amounts.notInvoiced;
  for (const part of parts) {
    const width = (await line.locator(`[data-part="${part}"]`).boundingBox())?.width ?? 0;
    expect(Math.abs(width - (track * amounts[part]) / earned), `${amounts.name}: ${part}`).toBeLessThanOrEqual(3);
  }
}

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
  await setWidth(page, isPhone);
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

/** The seeded days of October 2026, one entry each. */
const OCTOBER_DAYS = ["2026-10-03", "2026-10-05", "2026-10-10", "2026-10-12", "2026-10-14"];

/** The period views whose Export opens the form: the days it starts on and the days its file then holds. */
const EXPORTS = [
  { id: "month", label: "This month", from: "2026-10-01", to: "2026-10-31", days: OCTOBER_DAYS },
  { id: "year", label: "This year", from: "2026-01-01", to: "2026-12-31", days: ["2026-03-02", ...OCTOBER_DAYS] },
];

/** The date of each entry row in the downloaded file's "Entries" sheet (its header and total rows hold text). */
async function entryDays(download: Download) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(await download.path());
  const days: string[] = [];
  book
    .getWorksheet("Entries")
    ?.getColumn(1)
    .eachCell((cell) => {
      if (cell.value instanceof Date) days.push(cell.value.toISOString().slice(0, 10));
    });
  return days;
}

test.describe("#1343: Export on Totals", () => {
  // The file stores a date as the browser's local midnight, read here as UTC: only a UTC browser gives the same day.
  test.use({ timezoneId: "UTC" });

  test("each period leads to an export of exactly that period", async ({ page, isPhone, audit, shot }) => {
    await setWidth(page, isPhone);
    await seed(page);
    await page.goto("/dashboard/report");
    const exportButton = page.getByRole("button", { name: "Export", exact: true });
    const form = page.getByRole("region", { name: "Export a date range" });

    for (const view of EXPORTS) {
      await test.step(view.label, async () => {
        await choice(page, view.label).click();
        await exportButton.click();
        await expect(form.getByLabel("From", { exact: true })).toHaveValue(view.from);
        await expect(form.getByLabel("To", { exact: true })).toHaveValue(view.to);
        await audit(`totals-export-${view.id}`);
        await shot(`totals-export-${view.id}`);
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          form.getByRole("button", { name: "Export Excel" }).click(),
        ]);
        expect(download.suggestedFilename()).toBe(`usehourly-${view.from}_to_${view.to}.xlsx`);
        expect(await entryDays(download)).toEqual(view.days);
        await expect(form).toHaveCount(0);
      });
    }

    await test.step("All time", async () => {
      await choice(page, "All time").click();
      await page.getByRole("link", { name: "Export", exact: true }).click();
      await expect(page).toHaveURL(/\/dashboard\/account#data$/);
      const card = page.getByRole("region", { name: "Download everything" });
      await expect(card.getByRole("button", { name: "Download everything" })).toBeVisible();
    });
  });
});

test("each period shows one line per client, with a bar split by status", async ({ page, isPhone }) => {
  await setWidth(page, isPhone);
  await seed(page);
  await page.goto("/dashboard/report");

  for (const view of VIEWS) {
    await test.step(view.label, async () => {
      await choice(page, view.label).click();
      await expectFigures(page, view.figures);
      const lines = clientsCard(page).locator("button[aria-expanded]");
      await expect(lines).toHaveText(view.lines.map(lineText));
      for (const line of view.lines) await expectBar(clientLine(page, line.name), line);
    });
  }
});

test("a client opens its projects and closes them again, by press and by keyboard", async ({
  page,
  isPhone,
  audit,
}) => {
  await setWidth(page, isPhone);
  await seed(page);
  await page.goto("/dashboard/report?period=year");
  const acme = clientLine(page, "Acme");
  const projects = clientsCard(page).getByRole("list", { name: "Projects of Acme" }).getByRole("listitem");
  const expectOpen = async () => {
    await expect(acme).toHaveAttribute("aria-expanded", "true");
    await expect(projects).toHaveText(
      [
        { ...ACME_YEAR, name: "Website", time: "4:55" },
        { name: "Support", time: "1:00", paid: 0, unpaid: 0, notInvoiced: 0 },
      ].map(lineText),
    );
  };
  const expectClosed = async () => {
    await expect(acme).toHaveAttribute("aria-expanded", "false");
    await expect(projects).toHaveCount(0);
    await expect(acme).toBeVisible();
  };

  await expectClosed();
  await acme.click();
  await expectOpen();
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await audit(`totals-client-open-${theme}`);
  }
  await acme.click();
  await expectClosed();

  await acme.focus();
  await page.keyboard.press("Enter");
  await expectOpen();
  await page.keyboard.press("Enter");
  await expectClosed();
});

const LONG_NAME = "Abcdefghij".repeat(8);

/**
 * Adds `count` clients to the signed-in account, each with one project at $100 an hour and time today, straight into the
 * local database. The first has an 80-character name and 1001 hours ($100,100).
 */
async function addClients(page: Page, count: number) {
  const session = (await (await page.request.get("/api/auth/session")).json()) as { user?: { id?: string } };
  const userId = session.user?.id ?? "";
  expect(userId).toMatch(/^[0-9a-f-]{20,}$/);
  const numbers = `WITH RECURSIVE n(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM n WHERE n < ${Math.floor(count)})`;
  const now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const run = (insert: string) => sql(`${numbers} ${insert}`.replace(/\s+/g, " "));
  run(`INSERT INTO clients (id, user_id, name, created_at)
    SELECT 'c' || n || '-${userId}', '${userId}', CASE n WHEN 1 THEN '${LONG_NAME}' ELSE 'Client ' || n END, ${now} FROM n`);
  run(`INSERT INTO projects (id, user_id, client_id, name, hourly_rate, billable, created_at)
    SELECT 'p' || n || '-${userId}', '${userId}', 'c' || n || '-${userId}', 'Work', 10000, 1, ${now} FROM n`);
  run(`INSERT INTO time_entries (id, user_id, project_id, date, minutes, note, created_at, updated_at)
    SELECT 'e' || n || '-${userId}', '${userId}', 'p' || n || '-${userId}', '${TODAY}',
      CASE n WHEN 1 THEN 60060 ELSE 30 END, '', ${now}, ${now} FROM n`);
}

test("with fifty clients every line stays one line on a phone", async ({ page, isPhone }) => {
  test.skip(!isPhone, "the width to prove is the phone's");
  await setWidth(page, isPhone);
  await seed(page);
  await addClients(page, 48); // and Acme and Birch
  await page.goto("/dashboard/report");

  const lines = clientsCard(page).locator("button[aria-expanded]");
  await expect(lines).toHaveCount(50);
  const drawn = await lines.evaluateAll((buttons) =>
    buttons.map((button) => {
      const rightEdge = button.closest("section")?.getBoundingClientRect().right ?? 0;
      const cells = [...button.querySelectorAll<HTMLElement>("[data-cell]")];
      const texts = cells.filter((cell) => cell.dataset.cell !== "bar");
      return {
        height: Math.round(button.getBoundingClientRect().height),
        wraps: texts.some(
          (cell) => cell.getBoundingClientRect().height > 1.5 * Number.parseFloat(getComputedStyle(cell).lineHeight),
        ),
        cut: texts.some((cell) => cell.dataset.cell !== "name" && cell.scrollWidth > cell.clientWidth + 1),
        outside: cells.some((cell) => cell.getBoundingClientRect().right > rightEdge),
      };
    }),
  );
  expect(new Set(drawn.map((line) => line.height)).size).toBe(1);
  expect(drawn[0]?.height).toBeGreaterThanOrEqual(44);
  expect(drawn.filter((line) => line.wraps || line.cut || line.outside)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  const long = clientLine(page, LONG_NAME);
  await expect(long).toContainText("1001:00 hours, $100,100.00 earned");
  const name = long.locator('[data-cell="name"]');
  await expect(name).toHaveCSS("text-overflow", "ellipsis");
  expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth && el.clientWidth > 0)).toBe(true);
});

/** Each pill of the period switch: its label, its lines of text, its height, and whether its track and screen hold it. */
const periodPills = (page: Page) =>
  period(page)
    .getByRole("button")
    .evaluateAll((buttons) =>
      buttons.map((button) => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const box = button.getBoundingClientRect();
        const track = button.closest("fieldset")?.getBoundingClientRect();
        return {
          label: button.textContent,
          lines: new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size,
          height: Math.round(box.height),
          // The page clips sideways overflow and a fieldset grows with its content, so both edges are checked.
          inside:
            !!track && box.left >= Math.max(track.left, 0) && box.right <= Math.min(track.right, window.innerWidth),
        };
      }),
    );

test("#1313: every period label stays on one line on a phone", async ({ page, isPhone }) => {
  test.skip(!isPhone, "the width to prove is the phone's");
  await startDemo(page);

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const address of ["/dashboard/report", "/dashboard/report?period=tax"]) {
      await page.goto(address);
      const isTax = address.endsWith("tax");
      await expect(heading(page, isTax ? /^Year summary · \d{4}$/ : "Totals")).toBeVisible();
      if (isTax) await expect(sections(page)).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await setTheme(page, theme);
        const at = `${width} wide, ${address}, ${theme}`;
        const pills = await periodPills(page);
        const height = pills[0]?.height ?? 0;
        expect(height, at).toBeGreaterThanOrEqual(44);
        expect(pills, at).toEqual(
          ["This month", "This year", "All time", "Tax year"].map((label) => ({
            label,
            lines: 1,
            height,
            inside: true,
          })),
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBeLessThanOrEqual(width);
      }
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
