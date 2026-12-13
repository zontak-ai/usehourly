"use client";

import { Button } from "@/components/ui/button";
import { moreToShow, type Page } from "@/lib/paginate";

/**
 * A phone's way down a long list (Cuco, 2026-12-13): one full-width "Show 5 more · 12 left" under the last row adds the
 * next batch below it, so a row opened and closed again is still where it was. Gone once every item is shown.
 */
export function ShowMore({
  page,
  size,
  onMore,
}: {
  page: Pick<Page<unknown>, "page" | "to" | "total">;
  /** The batch size: one page. */
  size: number;
  /** Shows pages 1 to `next` (the caller's page number goes up by one). */
  onMore: (next: number) => void;
}) {
  const { next, left } = moreToShow(page, size);
  if (left === 0) return null;
  return (
    <Button type="button" variant="outline" className="h-11 w-full" onClick={() => onMore(page.page + 1)}>
      Show {next} more · {left} left
    </Button>
  );
}
