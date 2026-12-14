import { describe, expect, it } from "vitest";

import { PAGE_SIZE_DESKTOP, PAGE_SIZE_PHONE, type PageSlot, pageSlots, paginate } from "@/lib/paginate";

const items = Array.from({ length: 8 }, (_, i) => `INV-${i + 1}`);

describe("paginating a list of invoices", () => {
  it("shows 3 per page on a phone and walks to a short last page", () => {
    expect(PAGE_SIZE_PHONE).toBe(3);
    const first = paginate(items, 1, PAGE_SIZE_PHONE);
    expect(first).toMatchObject({ items: ["INV-1", "INV-2", "INV-3"], page: 1, pages: 3, from: 1, to: 3, total: 8 });
    const last = paginate(items, 3, PAGE_SIZE_PHONE);
    expect(last).toMatchObject({ items: ["INV-7", "INV-8"], page: 3, from: 7, to: 8 });
  });

  it("shows 10 per page on a wide screen, so 8 invoices fit on one page", () => {
    expect(PAGE_SIZE_DESKTOP).toBe(10);
    expect(paginate(items, 1, PAGE_SIZE_DESKTOP)).toMatchObject({ pages: 1, from: 1, to: 8 });
  });

  it("shows everything on one page when there is no page limit (a phone scrolls Week's whole By project list)", () => {
    const rows = Array.from({ length: 18 }, (_, i) => i);
    const all = paginate(rows, 1, Number.POSITIVE_INFINITY);
    expect(all.items).toHaveLength(18);
    expect([all.page, all.pages, all.from, all.to, all.total]).toEqual([1, 1, 1, 18, 18]);
    expect(paginate([], 1, Number.POSITIVE_INFINITY)).toMatchObject({ items: [], pages: 1, from: 0, to: 0 });
  });

  it("moves a page number that no longer exists inside the range (a filter shrank the list)", () => {
    expect(paginate(items, 9, 3).page).toBe(3);
    expect(paginate(items, 0, 3).page).toBe(1);
    expect(paginate(items, Number.NaN, 3).page).toBe(1);
  });

  it("an empty list is one empty page", () => {
    expect(paginate([], 1, 3)).toEqual({ items: [], page: 1, pages: 1, from: 0, to: 0, total: 0 });
  });

  it("never divides by a zero or negative page size", () => {
    expect(paginate(items, 1, 0).items).toHaveLength(1);
    expect(paginate(items, 1, -4).items).toHaveLength(1);
  });
});

/** The pager as a person reads it: `1 … 4 5 6 … 12`. */
const read = (slots: PageSlot[]) => slots.map((s) => (typeof s === "number" ? String(s) : "…")).join(" ");

describe("the page buttons of a pager", () => {
  it("one page is one button (the pager hides itself), two pages are 1 2 with no gap", () => {
    expect(read(pageSlots(1, 1))).toBe("1");
    expect(read(pageSlots(1, 2))).toBe("1 2");
    expect(read(pageSlots(2, 2))).toBe("1 2");
  });

  it("many pages show the first, the last and the current page with one on each side, and gaps between", () => {
    expect(read(pageSlots(5, 12))).toBe("1 … 4 5 6 … 12");
    expect(read(pageSlots(1, 12))).toBe("1 2 … 12");
    expect(read(pageSlots(12, 12))).toBe("1 … 11 12");
    expect(pageSlots(5, 12)).toEqual([1, { from: 2, to: 3 }, 4, 5, 6, { from: 7, to: 11 }, 12]);
  });

  it("never hides a single page behind a gap: it shows that page instead", () => {
    expect(read(pageSlots(4, 12))).toBe("1 2 3 4 5 … 12"); // not "1 … 3 4 5 … 12"
    expect(read(pageSlots(9, 12))).toBe("1 … 8 9 10 11 12");
    expect(read(pageSlots(3, 7))).toBe("1 2 3 4 … 7");
  });

  it("a phone keeps only the current page between the gaps, so the row fits 360px", () => {
    expect(read(pageSlots(5, 12, 0))).toBe("1 … 5 … 12");
    expect(read(pageSlots(3, 5, 0))).toBe("1 2 3 4 5");
    // The widest phone row: 5 slots, plus Previous and Next.
    for (let p = 1; p <= 40; p++) expect(pageSlots(p, 40, 0).length).toBeLessThanOrEqual(5);
  });

  it("every page of a long list is reachable from page 1: shown as a button or inside a gap", () => {
    const slots = pageSlots(1, 12);
    const reachable = slots.flatMap((s) =>
      typeof s === "number" ? [s] : Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i),
    );
    expect(reachable).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
});
