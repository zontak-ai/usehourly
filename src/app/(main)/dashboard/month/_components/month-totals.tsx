"use client";

import Link from "next/link";

import { keepPreviousData } from "@tanstack/react-query";

import { LoadFailed } from "@/components/load-failed";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDuration } from "@/lib/duration";
import { invoicePath } from "@/lib/invoice-list";
import { formatMoney } from "@/lib/money";
import { trpc } from "@/lib/trpc";

const NAME = "Month totals";
const TOTALS_PAGE = "/dashboard/report";
/** On a phone the label stands over its figure; 44px high in every state, so the strip never changes height. */
const CELL = "flex min-h-[44px] flex-col justify-center sm:flex-row sm:items-center sm:justify-start sm:gap-1.5";

/** One labelled figure of the strip, a link when `href` is set; without a `value` it is still loading. */
function Figure({ label, value, href }: { label: string; value: string | undefined; href?: string }) {
  const content = (
    <>
      <span className="text-foreground/75 text-xs sm:text-sm">{label}</span>{" "}
      {value === undefined ? (
        <Skeleton className="h-5 w-16" />
      ) : (
        <span className={`font-semibold tabular-nums ${href ? "underline underline-offset-4" : ""}`}>{value}</span>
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
 * The thin strip at the top of the Time page: the shown month's hours, money ready to invoice and money unpaid on the
 * invoices issued in it, over every project. Unpaid opens those invoices. Without a rate, or before the first entry
 * (`firstRun`), only the hours show.
 */
export function MonthTotals({ first, firstRun }: { first: string; firstRun: boolean }) {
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
      <Figure label="This month" value={shown && formatDuration(shown.minutes)} />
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
