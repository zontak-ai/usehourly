"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { usePhone } from "@/components/use-page-size";
import { pageSlots } from "@/lib/paginate";

const SQUARE = "size-8 max-md:size-10"; // the size of an icon button, so the gap lines up with the numbers

/**
 * Previous, the page numbers, Next: `‹ 1 … 4 5 6 … 12 ›`. Each "…" is a small picker of the pages it hides, so any page
 * is one pick away (page 1 to page 9 of 12 without stepping). The current page is marked (`aria-current="page"`). On a phone, or with `compact` (a narrow card), only the current page sits between the gaps
 * (`‹ 1 … 5 … 12 ›`), so the row fits a 360px screen. Renders nothing for a single page.
 */
export function PageNumbers({
  page,
  pages,
  onPage,
  compact = false,
}: {
  page: number;
  pages: number;
  onPage: (next: number) => void;
  compact?: boolean;
}) {
  const phone = usePhone();
  if (pages <= 1) return null;
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        size="icon"
        variant="outline"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
        aria-label="Previous page"
      >
        <ChevronLeft />
      </Button>
      {pageSlots(page, pages, phone || compact ? 0 : 1).map((slot, i, all) =>
        typeof slot === "object" ? (
          // Keyed by side (before or after the current page), so a pick keeps the same picker and its keyboard focus.
          <GapPicker
            key={all.indexOf(page) > i ? "gap-before" : "gap-after"}
            from={slot.from}
            to={slot.to}
            onPage={onPage}
          />
        ) : (
          <Button
            key={slot}
            type="button"
            size="icon"
            variant={slot === page ? "default" : "ghost"}
            className="tabular-nums"
            aria-current={slot === page ? "page" : undefined}
            aria-label={`Page ${slot}`}
            onClick={() => onPage(slot)}
          >
            {slot}
          </Button>
        ),
      )}
      <Button
        type="button"
        size="icon"
        variant="outline"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
        aria-label="Next page"
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

/** The "…" of a gap: a native list of the pages it hides (a wheel on a phone). It always reads "…": picking jumps. */
function GapPicker({ from, to, onPage }: { from: number; to: number; onPage: (next: number) => void }) {
  const hidden = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return (
    <select
      aria-label={`More pages, ${from} to ${to}`}
      title={`Pages ${from} to ${to}`}
      value=""
      onChange={(e) => onPage(Number(e.target.value))}
      className={`${SQUARE} text-muted-foreground hover:bg-muted focus-visible:ring-ring/50 cursor-pointer appearance-none rounded-xl bg-transparent text-center text-sm outline-none [text-align-last:center] focus-visible:ring-3`}
    >
      <option value="" disabled hidden>
        …
      </option>
      {hidden.map((p) => (
        <option key={p} value={p}>
          Page {p}
        </option>
      ))}
    </select>
  );
}
