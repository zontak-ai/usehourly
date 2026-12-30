import { describe, expect, it } from "vitest";

import { pageSlots } from "@/lib/paginate";
import type { SheetEntry } from "@/lib/timesheet";
import {
  countEntryDays,
  groupByDay,
  groupByProject,
  orderByProject,
  paginate,
  searchWorkItems,
  WORK_ITEMS_PAGE_SIZE,
} from "@/lib/work-items";

function entry(i: number, over: Partial<SheetEntry> = {}): SheetEntry {
  return {
    id: `e${i}`,
    project_id: "p1",
    date: `2026-10-${String(((i - 1) % 28) + 1).padStart(2, "0")}`,
    minutes: 30 + i,
    note: `task ${i}`,
    started_at: null,
    project: { name: "Website", hourly_rate: 10000, billable: true, client: { name: "Acme", color: "#10b981" } },
    ...over,
  };
}

describe("month work-items list", () => {
  const entries = Array.from({ length: 20 }, (_, i) => entry(i + 1));

  it("shows 5 per page and walks all 20 items across 4 pages", () => {
    expect(WORK_ITEMS_PAGE_SIZE).toBe(5);
    const p1 = paginate(entries, 1);
    expect(p1).toMatchObject({ page: 1, pages: 4, total: 20, from: 1, to: 5 });
    expect(p1.items).toHaveLength(5);
    expect(p1.items[0].id).toBe("e1");

    const p2 = paginate(entries, 2);
    expect(p2.items[0].id).toBe("e6"); // paging moves to the 6th entry

    const p4 = paginate(entries, 4);
    expect(p4).toMatchObject({ page: 4, from: 16, to: 20 });
    expect(p4.items.map((e) => e.id)).toEqual(["e16", "e17", "e18", "e19", "e20"]);
  });

  it("a month of 60 entries: jump from page 1 to page 9, then to the last page and back to page 1", () => {
    const month = Array.from({ length: 60 }, (_, i) => entry(i + 1));
    const p1 = paginate(month, 1);
    expect(p1.pages).toBe(12);
    // Page 9 is not a button on page 1 (1 2 … 12); it sits inside the gap, which is a picker of pages 3 to 11.
    const gap = pageSlots(p1.page, p1.pages).find((s) => typeof s === "object");
    expect(gap).toEqual({ from: 3, to: 11 });

    const p9 = paginate(month, 9);
    expect(p9).toMatchObject({ page: 9, from: 41, to: 45 });
    expect(p9.items.map((e) => e.id)).toEqual(["e41", "e42", "e43", "e44", "e45"]);
    expect(pageSlots(9, 12)).toEqual([1, { from: 2, to: 7 }, 8, 9, 10, 11, 12]); // the last page is a button

    const p12 = paginate(month, 12);
    expect(p12).toMatchObject({ page: 12, from: 56, to: 60 });
    expect(p12.items.map((e) => e.id)).toEqual(["e56", "e57", "e58", "e59", "e60"]);
    expect(pageSlots(12, 12)[0]).toBe(1); // page 1 is a button from the last page

    expect(paginate(month, 1).items.map((e) => e.id)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
  });

  it("a month with 5 or fewer entries is one page, so no pager is needed", () => {
    expect(paginate(entries.slice(0, 5), 1)).toMatchObject({ pages: 1, from: 1, to: 5, total: 5 });
    expect(paginate(entries.slice(0, 3), 1)).toMatchObject({ pages: 1, from: 1, to: 3, total: 3 });
  });

  it("clamps out-of-range pages and handles an empty list", () => {
    expect(paginate(entries, 99).page).toBe(4);
    expect(paginate(entries, 0).page).toBe(1);
    expect(paginate([], 1)).toMatchObject({ items: [], page: 1, pages: 1, total: 0, from: 0, to: 0 });
  });

  it("searches note, project, client and date; every word must match", () => {
    const mixed = [
      entry(1, { note: "homepage hero" }),
      entry(2, {
        note: "invoice export",
        project: { name: "Billing", hourly_rate: 0, billable: true, client: { name: "Globex", color: "#000" } },
      }),
      entry(3, { note: "Homepage footer", date: "2026-10-09" }),
    ];
    expect(searchWorkItems(mixed, "HOMEPAGE").map((e) => e.id)).toEqual(["e1", "e3"]); // case-insensitive
    expect(searchWorkItems(mixed, "globex export").map((e) => e.id)).toEqual(["e2"]); // client + note
    expect(searchWorkItems(mixed, "homepage 2026-10-09").map((e) => e.id)).toEqual(["e3"]); // date narrows
    expect(searchWorkItems(mixed, "nothing like this")).toEqual([]);
    expect(searchWorkItems(mixed, "   ")).toHaveLength(3); // blank search = everything
  });

  it("a search that narrows the list re-paginates from its own total", () => {
    const grouped = Array.from({ length: 20 }, (_, i) =>
      entry(i + 1, { note: `${i < 11 ? "alpha" : "beta"} task ${i + 1}` }),
    );
    const hits = searchWorkItems(grouped, "alpha"); // 11 of the 20
    expect(hits).toHaveLength(11);
    expect(paginate(hits, 1)).toMatchObject({ pages: 3, total: 11, from: 1, to: 5 });
    expect(paginate(hits, 3)).toMatchObject({ from: 11, to: 11 });
    // A bare digit also matches the date (…-10-…), so notes are the place to be specific.
    expect(searchWorkItems(entries, "task 15").map((e) => e.id)).toEqual(["e15"]);
  });
});

describe("grouping by day", () => {
  it("groups a page by date and totals each day across every match, not just the visible page", () => {
    const all = [
      entry(1, { date: "2026-10-05", minutes: 30 }),
      entry(2, { date: "2026-10-05", minutes: 45 }),
      entry(3, { date: "2026-10-05", minutes: 15 }),
      entry(4, { date: "2026-10-04", minutes: 60 }),
    ];
    const page = all.slice(0, 2); // the page cuts the 5th in half
    const groups = groupByDay(page, all);
    expect(groups).toHaveLength(1);
    expect(groups[0].date).toBe("2026-10-05");
    expect(groups[0].items.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(groups[0].minutes).toBe(90); // 30 + 45 + 15, including the entry on the next page

    const next = groupByDay(all.slice(2), all);
    expect(next.map((g) => [g.date, g.minutes])).toEqual([
      ["2026-10-05", 90],
      ["2026-10-04", 60],
    ]);
  });
});

describe("grouping by project", () => {
  it("totals each project without its drafts, orders by that total, and keeps the drafts in the day's total", () => {
    const all = [
      entry(1, { project_id: "drafted", date: "2026-10-05", minutes: 30 }),
      entry(2, { project_id: "drafted", date: "2026-10-05", minutes: 200, state: "draft" }),
      entry(3, { project_id: "approved", date: "2026-10-05", minutes: 45, state: "confirmed" }),
    ];

    const ordered = orderByProject(all);
    const groups = groupByProject(ordered, ordered);

    expect(groups.map((g) => [g.projectId, g.minutes, g.waiting])).toEqual([
      ["approved", 45, 0],
      ["drafted", 30, 200],
    ]);
    expect(groups[1].items.map((e) => e.id)).toEqual(["e1", "e2"]);
    expect(groupByDay(all, all)[0].minutes).toBe(275);
  });
});

describe("countEntryDays", () => {
  it("counts the different dates the entries cover", () => {
    expect(countEntryDays([])).toBe(0);
    const same = [1, 2, 3].map((i) => entry(i, { date: "2026-09-08" }));
    expect(countEntryDays(same)).toBe(1);
    expect(countEntryDays([entry(1, { date: "2026-09-08" }), entry(2, { date: "2026-09-10" })])).toBe(2);
  });
});
