"use client";

import type { ReactNode } from "react";

import Link from "next/link";

import { keepPreviousData } from "@tanstack/react-query";

import { LoadFailed } from "@/components/load-failed";
import { Skeleton } from "@/components/ui/skeleton";
import { WaitingLink } from "@/components/waiting-link";
import { formatDuration } from "@/lib/duration";
import { invoicePath } from "@/lib/invoice-list";
import { formatMoney } from "@/lib/money";
import { trpc } from "@/lib/trpc";

import { shownMonthWords } from "./shown-month-words";

const NAME = "Month totals";
const TOTALS_PAGE = "/dashboard/report";
/** On a phone the label stands over its figure; 44px high in every state, so the strip never changes height. */
const CELL = "flex min-h-[44px] flex-col justify-center sm:flex-row sm:items-center sm:justify-start sm:gap-1.5";

/**
 * One labelled figure of the strip, a link when `href` is set; without a `value` it is still loading. `after` stands
 * behind the value, on the value's line also on a phone; it is for a figure without `href` (no link inside a link).
 */
function Figure({
  label,
  value,
  href,
  after,
}: {
  label: string;
  value: string | undefined;
  href?: string;
  after?: ReactNode;
}) {
  const content = (
    <>
      <span className="text-foreground/75 text-xs sm:text-sm">{label}</span>{" "}
      {value === undefined ? (
        <Skeleton className="h-5 w-16" />
      ) : (
        <span className="flex items-center gap-x-1.5">
          <span className={`font-semibold tabular-nums ${href ? "underline underline-offset-4" : ""}`}>{value}</span>
          {after}
        </span>
      )}
    </>
  );
  return href ? (
    <Link href={href} className={CELL}>
      {content}
    </Link>
  ) : (
    <div className={CELL}>{content}</div>
  );
}

function Separator() {
  return (
    <span aria-hidden="true" className="text-muted-foreground max-sm:hidden">
      ·
    </span>
  );
}

/**
 * The thin strip at the top of the Time page: the shown month's approved hours (with the time in drafts that waits beside
 * them), money ready to invoice and money unpaid on the invoices issued in it, over every project. Unpaid opens those
 * invoices. Without a rate, or before the first entry (`firstRun`), only the hours show. The hours' label names the shown
 * month.
 */
export function MonthTotals({ first, today, firstRun }: { first: string; today: string; firstRun: boolean }) {
  const totals = trpc.timeStrip.month.useQuery({ month: first.slice(0, 7) }, { placeholderData: keepPreviousData });
  if (totals.isError && !totals.data) {
    return (
      <section aria-label={NAME}>
        <LoadFailed onRetry={() => void totals.refetch()}>Couldn't load the month's totals.</LoadFailed>
      </section>
    );
  }
  // While another month loads, the previous answer only says which cells to draw: its figures are another month's.
  const shown = totals.isPlaceholderData ? undefined : totals.data;
  const money = (cents: number | undefined) =>
    shown && cents !== undefined ? formatMoney(cents, shown.currency) : undefined;
  return (
    <section
      aria-label={NAME}
      aria-busy={!shown}
      className="flex flex-wrap items-center justify-between gap-x-2 px-1 text-sm sm:justify-start"
    >
      <Figure
        label={shownMonthWords(first, today).label}
        value={shown && formatDuration(shown.minutes)}
        // The negative margin keeps the cell 44px high on a phone, where the link stands under the label.
        after={shown && <WaitingLink minutes={shown.waitingMinutes} className="-my-0.5" />}
      />
      {totals.data?.hasRates && !firstRun && (
        <>
          <Separator />
          <Figure label="Ready to invoice" value={money(shown?.readyCents)} href={TOTALS_PAGE} />
          <Separator />
          <Figure label="Unpaid" value={money(shown?.waitingCents)} href={invoicePath(null, first.slice(0, 7))} />
        </>
      )}
    </section>
  );
}
