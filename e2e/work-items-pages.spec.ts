import { expect, test } from "@playwright/test";

import { addEntries, firstClient, openAllEntries, startDemo, trpc } from "./helpers";
import { today } from "./today";

test.describe("a wide screen: numbered page buttons", () => {
  test.skip(({ isMobile }) => isMobile, "a phone has Show more, not page buttons (last test)");

  /** "All entries this month" shows 5 entries per page on a wide screen (Cuco, 2026-12-12). */
  test("the work list is paginated 5 per page, and Next page moves to the 6th entry", async ({ page }) => {
    await startDemo(page);
    // The 1st of this (local) month: never in the future and always in the month shown, so the list has more than one
    // page on any date (the sample month alone can be short, e.g. 9 entries on 16 November 2026).
    await addEntries(page, `${today().slice(0, 8)}01`, 11);
    await page.goto("/dashboard/month");
    await openAllEntries(page); // folded behind "All entries this month"

    const list = page.getByRole("region", { name: "All entries this month" });
    const size = 5;
    const range = list.getByText(/^Showing 1–\d+ of \d+$/);
    await expect(range).toBeVisible();
    const [, shown, total] = (await range.innerText()).match(/Showing 1–(\d+) of (\d+)/) ?? [];
    expect(Number(total)).toBeGreaterThan(size); // more entries than one page
    expect(Number(shown)).toBe(size);

    await list.getByRole("button", { name: "Next page" }).click();
    await expect(list.getByText(new RegExp(`^Showing ${size + 1}–`))).toBeVisible();
  });

  /** Numbered pages with "…" pickers: any page is one pick away (Cuco, 2026-12-13). */
  test("with 60 entries, jump straight from page 1 to page 9, then to the last page and back to page 1", async ({
    page,
  }) => {
    await startDemo(page);
    // 60 entries noted "Jump 01" to "Jump 60" on the 1st of this month; the search narrows the list to exactly these.
    const projectId = (await firstClient(page)).projects[0].id;
    const date = `${today().slice(0, 8)}01`;
    for (let i = 1; i <= 60; i++) {
      await trpc(page, "entry.create", { projectId, date, minutes: 15, note: `Jump ${String(i).padStart(2, "0")}` });
    }
    await page.goto("/dashboard/month");
    await openAllEntries(page);

    const list = page.getByRole("region", { name: "All entries this month" });
    await list.getByRole("searchbox", { name: "Search entries" }).fill("Jump");
    const pager = list.getByRole("navigation", { name: "Entry pages" });
    const notes = () => list.getByText(/^Jump \d\d$/).allInnerTexts();
    await expect(list.getByText("Showing 1–5 of 60")).toBeVisible();
    await expect(pager.getByRole("button", { name: "Page 1", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(pager.getByRole("button", { name: "Previous page" })).toBeDisabled();
    const firstPage = await notes();
    expect(firstPage).toHaveLength(5);

    // Page 9 is not a button on page 1; the "…" after the first pages lists it.
    await expect(pager.getByRole("button", { name: "Page 9", exact: true })).toHaveCount(0);
    await pager
      .getByRole("combobox", { name: /^More pages/ })
      .first()
      .selectOption("9");
    await expect(list.getByText("Showing 41–45 of 60")).toBeVisible();
    await expect(pager.getByRole("button", { name: "Page 9", exact: true })).toHaveAttribute("aria-current", "page");
    const ninth = await notes();
    expect(ninth).toHaveLength(5);
    expect(ninth.filter((n) => firstPage.includes(n))).toEqual([]);

    await pager.getByRole("button", { name: "Page 12", exact: true }).click();
    await expect(list.getByText("Showing 56–60 of 60")).toBeVisible();
    await expect(pager.getByRole("button", { name: "Next page" })).toBeDisabled();

    await pager.getByRole("button", { name: "Page 1", exact: true }).click();
    await expect(list.getByText("Showing 1–5 of 60")).toBeVisible();
    expect(await notes()).toEqual(firstPage);
  });

  test("one page hides the pager; two pages show 1 and 2 with no gap", async ({ page }) => {
    await startDemo(page);
    const projectId = (await firstClient(page)).projects[0].id;
    const date = `${today().slice(0, 8)}01`;
    await trpc(page, "entry.create", { projectId, date, minutes: 15, note: "Solo" });
    for (let i = 1; i <= 7; i++) await trpc(page, "entry.create", { projectId, date, minutes: 15, note: `Pair ${i}` });
    await page.goto("/dashboard/month");
    await openAllEntries(page);

    const list = page.getByRole("region", { name: "All entries this month" });
    const search = list.getByRole("searchbox", { name: "Search entries" });
    const pager = list.getByRole("navigation", { name: "Entry pages" });

    await search.fill("Solo"); // one entry: one page, no pager
    await expect(list.getByText("Showing 1–1 of 1")).toBeVisible();
    await expect(pager).toHaveCount(0);

    await search.fill("Pair"); // seven entries: two pages
    await expect(list.getByText("Showing 1–5 of 7")).toBeVisible();
    await expect(pager.getByRole("button", { name: /^Page \d+$/ })).toHaveText(["1", "2"]);
    await expect(pager.getByRole("combobox")).toHaveCount(0); // no "…"
    await pager.getByRole("button", { name: "Page 2", exact: true }).click();
    await expect(list.getByText("Showing 6–7 of 7")).toBeVisible();
  });
});

/** On a phone the list grows 5 at a time under one "Show more" button (Cuco, 2026-12-13). */
test.describe("a phone: Show more", () => {
  test.skip(({ isMobile }) => !isMobile, "a wide screen has page buttons");
  test("Show more adds 5 at a time under the first 5, keeps one day header, and a new search starts over", async ({
    page,
  }) => {
    await startDemo(page);
    const projectId = (await firstClient(page)).projects[0].id;
    const date = `${today().slice(0, 8)}01`;
    for (let i = 1; i <= 12; i++) {
      await trpc(page, "entry.create", { projectId, date, minutes: 15, note: `Batch ${String(i).padStart(2, "0")}` });
    }
    await page.goto("/dashboard/month");
    await openAllEntries(page);

    const list = page.getByRole("region", { name: "All entries this month" });
    const search = list.getByRole("searchbox", { name: "Search entries" });
    const more = list.getByRole("button", { name: /^Show \d+ more/ });
    const notes = () => list.getByText(/^Batch \d\d$/).allInnerTexts();
    const total = list.getByText("Total", { exact: true }).locator(".."); // the day header's "Total 3:00"
    await search.fill("Batch");

    await expect(list.getByRole("navigation", { name: "Entry pages" })).toHaveCount(0); // no page buttons on a phone
    await expect(more).toHaveText("Show 5 more · 7 left");
    const first = await notes();
    expect(first).toHaveLength(5);
    await expect(total).toHaveCount(1);
    const dayTotal = (await total.textContent()) ?? ""; // "Total3:00": the whole day's total, already with only 5 shown

    await more.click();
    await expect(more).toHaveText("Show 2 more · 2 left");
    const ten = await notes();
    expect(ten.slice(0, 5)).toEqual(first); // the first five stay on top; the next five come below
    expect(ten).toHaveLength(10);
    await expect(total).toHaveCount(1); // still ONE header for the day, with the same total
    await expect(total).toHaveText(dayTotal);

    await more.click();
    await expect(more).toHaveCount(0); // all 12 shown: the button is gone
    expect(await notes()).toHaveLength(12);

    await search.fill("Batc"); // a new search starts at its first batch
    await expect(more).toHaveText("Show 5 more · 7 left");
    expect(await notes()).toEqual(first);
  });
});
