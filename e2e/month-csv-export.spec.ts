import type { Page } from "@playwright/test";

import { FEATURES } from "../src/lib/features";
import { expect, openAllEntries, startFreshAccount, test, trpc } from "./helpers";
import { readFileSync } from "node:fs";

/**
 * "Download this month as CSV" in Month's Export menu (Week's until issue 676): the file holds the month's entries the
 * page shows (after the project filter; never the days of the months around it that the grid shows), with the Excel
 * rules (no 0-minute entries, so no just-started timer). September 2026 is used, so the dates never depend on today.
 */
const MONTH = "/dashboard/month?month=2026-09&date=2026-09-08";
const HEADER = "Date,Client,Project,Note,Hours (decimal),Total minutes,Billable,Rate (per hour),Amount,Currency";

/** A new account (currency USD) with client Acme and its project General, billable at $100 an hour. */
async function seed(page: Page) {
  await startFreshAccount(page, "Acme");
  const res = await page.request.get("/api/trpc/clients.list");
  const clients = ((await res.json()) as { result: { data: { id: string; projects: { id: string }[] }[] } }).result
    .data;
  const general = clients[0].projects[0].id;
  await trpc(page, "project.update", { id: general, hourlyRate: 10000, billable: true });
  const add = (projectId: string, date: string, minutes: number, note: string) =>
    trpc(page, "entry.create", { projectId, date, minutes, note });
  return { clientId: clients[0].id, general, add };
}

/** Opens Export, picks the CSV item and returns the file's name and its lines (the UTF-8 BOM taken off). */
async function downloadCsv(page: Page, period: "week" | "month" = "month") {
  await page.getByRole("button", { name: /^(Share & export|Export)$/ }).click();
  const item = page.getByRole("menuitem", { name: `Download this ${period} as CSV` });
  await expect(item).not.toHaveAttribute("aria-disabled", "true");
  const [download] = await Promise.all([page.waitForEvent("download"), item.click()]);
  const text = readFileSync(await download.path(), "utf8");
  expect(text.startsWith("﻿"), "the file starts with a UTF-8 BOM").toBe(true);
  const lines = text.slice(1).split("\r\n").filter(Boolean);
  return { name: download.suggestedFilename(), lines };
}

test("the month's CSV has its name, the header and one row per entry the page shows", async ({ page }) => {
  const { general, add } = await seed(page);
  await add(general, "2026-09-08", 90, "Design");
  await add(general, "2026-09-09", 30, "=1+1"); // would run as a formula in a spreadsheet
  await trpc(page, "entry.start", { projectId: general, date: "2026-09-10", note: "Still running" });

  await page.goto(MONTH);
  await openAllEntries(page);
  await expect(page.getByRole("region", { name: "All entries this month" })).toContainText("Design");
  const { name, lines } = await downloadCsv(page);

  expect(name).toBe("usehourly-2026-09.csv");
  expect(lines[0]).toBe(HEADER);
  expect(lines[1]).toBe("2026-09-08,Acme,General,Design,1.5,90,Yes,100,150,USD");
  expect(lines[2]).toBe("2026-09-09,Acme,General,'=1+1,0.5,30,Yes,100,50,USD");
  // The timer that just started holds 0 minutes, so it is left out, as in the Excel file.
  expect(lines).toHaveLength(3);
  expect(lines.join("\n")).not.toContain("Still running");
});

test("an entry on a day marked non-billable is not in the CSV", async ({ page }) => {
  test.skip(!FEATURES.nonBillableDays, "Non-billable days are hidden in this release (src/lib/features.ts)");
  const { general, add } = await seed(page);
  await add(general, "2026-09-08", 90, "Design");
  await add(general, "2026-09-09", 60, "Day off work");
  await trpc(page, "entry.setNonBillable", { date: "2026-09-09", nonBillable: true });

  await page.goto(MONTH);
  await openAllEntries(page);
  await expect(page.getByRole("region", { name: "All entries this month" })).toContainText("Day off work");
  const { lines } = await downloadCsv(page);

  expect(lines).toEqual([HEADER, "2026-09-08,Acme,General,Design,1.5,90,Yes,100,150,USD"]);
});

test("with a project filter the CSV holds only that project's entries", async ({ page }) => {
  const { clientId, general, add } = await seed(page);
  const other = await trpc<{ id: string }>(page, "project.create", { clientId, name: "Support", hourlyRate: 5000 });
  await add(general, "2026-09-08", 60, "General work");
  await add(other.id, "2026-09-08", 45, "Call");
  await add(other.id, "2026-09-11", 15, "Email");

  await page.goto(`${MONTH}&project=${other.id}`);
  await openAllEntries(page);
  const list = page.getByRole("region", { name: "All entries this month" });
  await expect(list).toContainText("Email");
  await expect(list).not.toContainText("General work");
  const { lines } = await downloadCsv(page);

  const rows = lines.slice(1);
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.split(",")[2]).toBe("Support");
});

test("after ‹ the CSV is the previous month's, and never the other month's days the grid shows", async ({ page }) => {
  const { general, add } = await seed(page);
  await add(general, "2026-09-08", 90, "This month");
  await add(general, "2026-08-31", 60, "Month before"); // a Monday: it shows in September's grid too
  await add(general, "2026-08-03", 30, "Month before too");

  await page.goto(MONTH);
  await openAllEntries(page); // Export lives in the Month view's list
  const september = await downloadCsv(page);
  expect(september.lines).toEqual([HEADER, "2026-09-08,Acme,General,This month,1.5,90,Yes,100,150,USD"]);

  await page.getByRole("button", { name: "Previous month" }).click();
  await openAllEntries(page);
  await expect(page.getByRole("region", { name: "All entries this month" })).toContainText("Month before");
  const { name, lines } = await downloadCsv(page);

  expect(name).toBe("usehourly-2026-08.csv");
  expect(lines).toEqual([
    HEADER,
    "2026-08-03,Acme,General,Month before too,0.5,30,Yes,100,50,USD",
    "2026-08-31,Acme,General,Month before,1,60,Yes,100,100,USD",
  ]);
});

test("Export waits for the entries: no menu while they load, then the CSV holds them", async ({ page }) => {
  const { general, add } = await seed(page);
  await add(general, "2026-09-08", 90, "Design");

  // Hold the month's entries: the item stays off until they arrive.
  let release!: () => void;
  const held = new Promise<void>((r) => {
    release = r;
  });
  const entryList = (url: URL) => url.pathname.includes("entry.list");
  await page.route(entryList, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${MONTH}${MONTH.includes("?") ? "&" : "?"}view=month`);
  // Export lives in the header of the month's list, so it is not there until the entries are: no half-ready file.
  await expect(page.getByRole("button", { name: /^(Share & export|Export)$/ })).toHaveCount(0);
  release();
  const item = page.getByRole("menuitem", { name: "Download this month as CSV" });
  await page.getByRole("button", { name: /^(Share & export|Export)$/ }).click();
  await expect(item).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await page.unroute(entryList);
  const { lines } = await downloadCsv(page);
  expect(lines).toEqual([HEADER, "2026-09-08,Acme,General,Design,1.5,90,Yes,100,150,USD"]);
});
