/** How many items one page of a long list shows: a few on a phone (one swipe of scrolling), more on a wide screen. */
export const PAGE_SIZE_PHONE = 3;
export const PAGE_SIZE_DESKTOP = 10;

export type Page<T> = {
  /** The items on this page. */
  items: T[];
  /** The page shown, 1-based, kept inside the real range. */
  page: number;
  pages: number;
  /** 1-based position of the first and last item shown, 0 when there are none. */
  from: number;
  to: number;
  total: number;
};

/** Cuts `items` into pages of `size`. A page number outside the range is moved inside it (a filter shrank the list). */
export function paginate<T>(items: readonly T[], page: number, size: number): Page<T> {
  // Infinity (or anything past the list) means one page with everything: 0 × Infinity would be NaN below.
  const per = Number.isFinite(size) ? Math.max(1, Math.floor(size)) : Math.max(1, items.length);
  const pages = Math.max(1, Math.ceil(items.length / per));
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const start = (current - 1) * per;
  const shown = items.slice(start, start + per);
  return {
    items: shown,
    page: current,
    pages,
    from: shown.length ? start + 1 : 0,
    to: start + shown.length,
    total: items.length,
  };
}

/**
 * Pages 1 to `page` together, for a phone's "Show more": the first page, then each tap adds the next `size` below it
 * (Cuco, 2026-12-13). The same `Page` as `paginate`, but its items start at the first one.
 */
export function paginateUpTo<T>(items: readonly T[], page: number, size: number): Page<T> {
  const last = paginate(items, page, size);
  return { ...last, items: items.slice(0, last.to), from: last.total ? 1 : 0 };
}

/** What "Show more" adds next (at most `size`) and how many are left after the items shown; 0 and 0 when all are in. */
export function moreToShow(page: Pick<Page<unknown>, "to" | "total">, size: number): { next: number; left: number } {
  const left = Math.max(0, page.total - page.to);
  return { next: Math.min(Math.max(1, Math.floor(size) || 1), left), left };
}

/** One slot of a pager: a page number, or a gap ("…") standing for the pages `from` to `to` that are left out. */
export type PageSlot = number | { from: number; to: number };

/**
 * The page buttons to show: the first and last page, the current one and `siblings` on each side of it, with a gap
 * where pages are left out: page 5 of 12 is `1 … 4 5 6 … 12`. A gap that would hide one page shows that page instead.
 */
export function pageSlots(current: number, pages: number, siblings = 1): PageSlot[] {
  const keep = new Set([1, pages]);
  for (let p = current - siblings; p <= current + siblings; p++) if (p >= 1 && p <= pages) keep.add(p);
  const slots: PageSlot[] = [];
  let last = 0;
  for (const p of [...keep].sort((a, b) => a - b)) {
    if (p - last === 2) slots.push(last + 1);
    else if (p - last > 2) slots.push({ from: last + 1, to: p - 1 });
    slots.push(p);
    last = p;
  }
  return slots;
}
