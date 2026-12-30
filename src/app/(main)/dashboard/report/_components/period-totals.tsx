"use client";

import { useState } from "react";

import Link from "next/link";

import type { inferRouterOutputs } from "@trpc/server";

import { ClientCurrency, useMoney } from "@/components/currency-provider";
import { EmptyState } from "@/components/empty-state";
import { LoadFailed } from "@/components/load-failed";
import { PageShell } from "@/components/page-shell";
import { SharePanel } from "@/components/share-export-menu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { WaitingLink } from "@/components/waiting-link";
import { formatDuration } from "@/lib/duration";
import { presetRange } from "@/lib/export-range";
import { isCurrency } from "@/lib/money";
import { yearRange } from "@/lib/report-year";
import { summaryInput, type TotalsTab } from "@/lib/totals-address";
import { trpc } from "@/lib/trpc";
import { useToday } from "@/lib/use-today";
import type { AppRouter } from "@/server/routers/_app";

import { ClientLines } from "./client-lines";
import { CurrencySelect, OneCurrencyNote } from "./currency-choice";
import { DraftsWaiting } from "./drafts-waiting";

type Period = Exclude<TotalsTab, "tax">;
type Figures = inferRouterOutputs<AppRouter>["totals"]["summary"]["figures"];

/**
 * `workScope` ends the lines under Paid and Unpaid. A month says that they count by the day of the work, so that "paid
 * this month" is not read into them.
 */
const PERIOD_WORDS: Record<Period, { name: string; empty: string; workScope: string }> = {
  month: {
    name: "Totals for this month",
    empty: "No hours to show for this month yet.",
    workScope: ", for this month's work",
  },
  year: { name: "Totals for this year", empty: "No hours to show for this year yet.", workScope: "" },
  all: { name: "Totals for all time", empty: "No hours to show yet.", workScope: "" },
};

/**
 * The days a period's export starts on: the whole month or the whole year. Not the dates of `totals.summary`, whose
 * month always ends on day 31. All time has none: it is longer than the range form takes.
 */
function exportDays(period: Period, today: string): { from: string; to: string } | null {
  if (period === "month") return presetRange("this-month", today);
  if (period === "year") return yearRange(Number(today.slice(0, 4)));
  return null;
}

/** "Export" beside the title. All time leads to Account's "Download everything"; the other periods open the form here. */
function ExportControl({ period, isOpen, onToggle }: { period: Period; isOpen: boolean; onToggle: () => void }) {
  const look = "text-foreground h-10 underline";
  if (period === "all") {
    return (
      <Button asChild variant="link" className={look}>
        <Link href="/dashboard/account#data">Export</Link>
      </Button>
    );
  }
  return (
    <Button type="button" variant="link" className={look} aria-expanded={isOpen} onClick={onToggle}>
      Export
    </Button>
  );
}

/** Hours, Earned, Paid and Unpaid for the time logged in one period, in one currency. */
export function PeriodTotals({ period }: { period: Period }) {
  // "This month" comes from the browser clock (the Worker runs in UTC).
  const today = useToday();
  const [picked, setPicked] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const days = today === null ? null : exportDays(period, today);
  const periodInput = summaryInput(period, today ?? "2000-01-01");
  const summary = trpc.totals.summary.useQuery(
    { ...periodInput, ...(isCurrency(picked) ? { currency: picked } : {}) },
    { enabled: today !== null },
  );
  const data = summary.data;
  return (
    <PageShell
      nav="report"
      title="Totals"
      actions={
        today !== null && (
          <div className="flex items-center gap-2">
            {data && data.currencies.length > 1 && (
              <CurrencySelect value={data.currency} currencies={data.currencies} onChange={setPicked} />
            )}
            <ExportControl period={period} isOpen={exporting} onToggle={() => setExporting((open) => !open)} />
          </div>
        )
      }
    >
      {/* Outside the choice below, so that the form keeps its dates while the figures of another currency load. */}
      {exporting && days && (
        <div className="w-full sm:max-w-xl">
          <SharePanel
            key={`${days.from}:${days.to}`}
            panel="range"
            projectId=""
            onClose={() => setExporting(false)}
            defaultFrom={days.from}
            defaultTo={days.to}
          />
        </div>
      )}
      {data ? (
        <ClientCurrency currency={data.currency}>
          {data.currencies.length > 1 && <OneCurrencyNote currency={data.currency} />}
          {data.figures.minutes === 0 ? (
            <NoHours sentence={PERIOD_WORDS[period].empty} waitingMinutes={data.waitingMinutes} />
          ) : (
            <>
              <FourFigures
                name={PERIOD_WORDS[period].name}
                workScope={PERIOD_WORDS[period].workScope}
                figures={data.figures}
                waitingMinutes={data.waitingMinutes}
              />
              {/* The projects of a line are asked in the currency of the lines shown. */}
              <ClientLines clients={data.clients} question={{ ...periodInput, currency: data.currency }} />
            </>
          )}
        </ClientCurrency>
      ) : summary.error ? (
        <LoadFailed onRetry={() => void summary.refetch()}>Couldn't load the totals.</LoadFailed>
      ) : (
        <Skeleton className="h-40 w-full rounded-3xl" />
      )}
    </PageShell>
  );
}

/** The empty card: it points to the Inbox when drafts wait, else to logging time. */
function NoHours({ sentence, waitingMinutes }: { sentence: string; waitingMinutes: number }) {
  if (waitingMinutes > 0) {
    return (
      <EmptyState className="py-14">
        <DraftsWaiting lead={sentence} minutes={waitingMinutes} />
      </EmptyState>
    );
  }
  return (
    <EmptyState className="py-14" title={sentence}>
      <Link href="/dashboard/month" className="text-foreground inline-block py-1 font-medium underline">
        Log time
      </Link>
    </EmptyState>
  );
}

/** `waitingMinutes` is the period's time in drafts, which Hours leaves out. */
function FourFigures({
  name,
  workScope,
  figures,
  waitingMinutes,
}: {
  name: string;
  workScope: string;
  figures: Figures;
  waitingMinutes: number;
}) {
  const money = useMoney();
  const cells = [
    {
      label: "Hours",
      value: formatDuration(figures.minutes),
      beside: <WaitingLink minutes={waitingMinutes} />,
      hint: "Time you logged",
    },
    { label: "Earned", value: money(figures.earnedCents), hint: "Billable time at today's rates" },
    { label: "Paid", value: money(figures.paidCents), hint: `On invoices marked paid${workScope}` },
    { label: "Unpaid", value: money(figures.unpaidCents), hint: `On invoices not paid yet${workScope}` },
  ];
  return (
    <section aria-label={name} className="bg-card ring-foreground/10 rounded-3xl shadow-[var(--shadow-sheet)] ring-1">
      <dl className="grid grid-cols-2 gap-x-3 gap-y-5 p-5 lg:grid-cols-4">
        {cells.map((cell) => (
          <div key={cell.label} className="flex min-w-0 flex-col gap-1">
            <dt className="text-foreground/75 font-mono text-[11px] tracking-widest uppercase">{cell.label}</dt>
            <dd className="font-display flex flex-wrap items-center gap-x-2 text-xl leading-none font-extrabold tabular-nums sm:text-3xl lg:text-2xl xl:text-3xl">
              {cell.value}
              {cell.beside}
            </dd>
            <dd className="text-foreground/75 text-sm">{cell.hint}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
