import { describe, expect, it } from "vitest";

import { moreToShow, PAGE_SIZE_PHONE, paginate, paginateUpTo } from "@/lib/paginate";
import type { SheetEntry } from "@/lib/timesheet";
import { groupByDay, searchWorkItems, WORK_ITEMS_PAGE_SIZE } from "@/lib/work-items";

/** An entry of `minutes` on `date` (only the fields the month list reads). */
function entry(id: string, date: string, minutes: number, note = id): SheetEntry {
  return {
    id,
    project_id: "p1",
    date,
    minutes,
    note,
    started_at: null,
    project: { name: "Website", hourly_rate: 10000, billable: true, client: { name: "Acme", color: "#10b981" } },
  };
}

/** What the phone shows after `taps` taps on "Show more": the view, and the button's words ("" once it is gone). */
function afterTaps<T>(items: readonly T[], size: number, taps: number) {
  const view = paginateUpTo(items, 1 + taps, size);
  const { next, left } = moreToShow(view, size);
  return { view, button: left ? `Show ${next} more · ${left} left` : "" };
}

describe("a phone walks the month's entries with Show more (Cuco, 2026-12-13)", () => {
  // 12 entries, newest day first: three on the 9th, four on the 8th (cut by the first batch edge), five on the 7th.
  const month = [
    ...["a1", "a2", "a3"].map((id) => entry(id, "2026-12-09", 60)),
    ...["b1", "b2", "b3", "b4"].map((id) => entry(id, "2026-12-08", 30)),
    ...["c1", "c2", "c3", "c4", "c5"].map((id) => entry(id, "2026-12-07", 15, `call ${id}`)),
  ];

  it("shows 5, then 10, then all 12; the button counts down and goes away; each day keeps one header and its whole total", () => {
    const first = afterTaps(month, WORK_ITEMS_PAGE_SIZE, 0);
    expect(first.view.items.map((e) => e.id)).toEqual(["a1", "a2", "a3", "b1", "b2"]);
    expect(first.view).toMatchObject({ from: 1, to: 5, total: 12 });
    expect(first.button).toBe("Show 5 more · 7 left");
    // The 8th is cut by the edge: it shows 2 of its 4 entries but the day's total is all four (2:00, not 1:00).
    expect(groupByDay(first.view.items, month).map((g) => [g.date, g.items.length, g.minutes])).toEqual([
      ["2026-12-09", 3, 180],
      ["2026-12-08", 2, 120],
    ]);

    const second = afterTaps(month, WORK_ITEMS_PAGE_SIZE, 1);
    // The first five stay where they were; the next five come below them.
    expect(second.view.items.map((e) => e.id)).toEqual(["a1", "a2", "a3", "b1", "b2", "b3", "b4", "c1", "c2", "c3"]);
    expect(second.button).toBe("Show 2 more · 2 left"); // the last batch is short
    // The 8th is now one group of four under ONE header, not two headers for the same day.
    expect(groupByDay(second.view.items, month).map((g) => [g.date, g.items.length, g.minutes])).toEqual([
      ["2026-12-09", 3, 180],
      ["2026-12-08", 4, 120],
      ["2026-12-07", 3, 75],
    ]);

    const all = afterTaps(month, WORK_ITEMS_PAGE_SIZE, 2);
    expect(all.view.items).toEqual(month);
    expect(all.view).toMatchObject({ from: 1, to: 12, page: 3, pages: 3 });
    expect(all.button).toBe(""); // every entry is shown: no button
  });

  it("a new search starts over at its own first batch (the list sets its page back to 1)", () => {
    const deep = afterTaps(month, WORK_ITEMS_PAGE_SIZE, 2);
    expect(deep.view.items).toHaveLength(12);
    const hits = searchWorkItems(month, "call"); // the five on the 7th
    const fresh = afterTaps(hits, WORK_ITEMS_PAGE_SIZE, 0);
    expect(fresh.view.items.map((e) => e.id)).toEqual(["c1", "c2", "c3", "c4", "c5"]);
    expect(fresh.button).toBe(""); // five fit in one batch
  });

  it("a page number past the end (the list shrank under it) shows everything, never an empty list", () => {
    const shrunk = month.slice(0, 4);
    expect(paginateUpTo(shrunk, 3, WORK_ITEMS_PAGE_SIZE)).toMatchObject({ from: 1, to: 4, page: 1, pages: 1 });
    expect(paginateUpTo([], 2, WORK_ITEMS_PAGE_SIZE)).toEqual({
      items: [],
      page: 1,
      pages: 1,
      from: 0,
      to: 0,
      total: 0,
    });
  });
});

describe("a phone walks the invoices 3 at a time; a wide screen keeps its numbered pages", () => {
  const invoices = Array.from({ length: 8 }, (_, i) => `INV-${i + 1}`);

  it("Show more adds 3, then the last 2 (it says 2, not 3), and is gone", () => {
    expect(afterTaps(invoices, PAGE_SIZE_PHONE, 0)).toMatchObject({
      view: { items: ["INV-1", "INV-2", "INV-3"] },
      button: "Show 3 more · 5 left",
    });
    expect(afterTaps(invoices, PAGE_SIZE_PHONE, 1).button).toBe("Show 2 more · 2 left"); // 6 of 8 shown
    expect(afterTaps(invoices, PAGE_SIZE_PHONE, 2)).toMatchObject({ view: { items: invoices }, button: "" });
  });

  it("the same page number on a wide screen is that page alone (desktop is unchanged)", () => {
    expect(paginate(invoices, 2, PAGE_SIZE_PHONE)).toMatchObject({ items: ["INV-4", "INV-5", "INV-6"], from: 4 });
    expect(paginateUpTo(invoices, 2, PAGE_SIZE_PHONE)).toMatchObject({ from: 1, to: 6 });
  });
});
