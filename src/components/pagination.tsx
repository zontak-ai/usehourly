"use client";

import { PageNumbers } from "@/components/page-numbers";
import type { Page } from "@/lib/paginate";

/**
 * "4–6 of 12" and the page buttons (`‹ 1 2 3 4 ›`, see `PageNumbers`). Renders nothing when everything fits on one page.
 * `compact` is for a narrow card (the invoice list): only the current page sits between the gaps.
 */
export function Pagination({
  page,
  noun,
  onPage,
  compact = false,
}: {
  page: Pick<Page<unknown>, "page" | "pages" | "from" | "to" | "total">;
  /** What the list holds, plural: "invoices". */
  noun: string;
  onPage: (next: number) => void;
  compact?: boolean;
}) {
  if (page.pages <= 1) return null;
  return (
    <nav aria-label={`${noun} pages`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <p className="text-foreground/75 text-sm tabular-nums" aria-live="polite">
        {page.from}–{page.to} of {page.total} <span className="sr-only">{noun}</span>
      </p>
      <div className="ml-auto">
        <PageNumbers page={page.page} pages={page.pages} onPage={onPage} compact={compact} />
      </div>
    </nav>
  );
}
