"use client";

import { useEffect, useState } from "react";

import { Download, Mail } from "lucide-react";
import { toast } from "sonner";

import { ClientCurrency } from "@/components/currency-provider";
import { EmptyState } from "@/components/empty-state";
import { PageShell } from "@/components/page-shell";
import { PeriodStepper } from "@/components/period-stepper";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocationHash } from "@/components/use-location-hash";
import { downloadAnnualXlsx } from "@/lib/export-annual-xlsx";
import { feature } from "@/lib/features";
import { isCurrency } from "@/lib/money";
import { reportYear, yearRange } from "@/lib/report-year";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";
import { yearSectionFromHash } from "@/lib/year-sections";

import { CurrencySelect, OneCurrencyNote } from "./currency-choice";
import { DraftsWaiting } from "./drafts-waiting";
import { ExpensesSection, expensesIn } from "./expenses-section";
import { YearSplit } from "./report-body";
import { ReportLoading } from "./report-client";

/** "‹ 2025 ›", and "Back to 2026" while another year than the current one is shown. */
function YearStepper({
  year,
  today,
  onChange,
}: {
  year: number;
  today: number | null;
  onChange: (year: number) => void;
}) {
  return (
    <div className="flex gap-2 sm:gap-1">
      {/* On a phone the label gives up its minimum width, so the arrows and "Back to …" fit on one line. */}
      <PeriodStepper
        className="flex-1 sm:flex-none max-sm:[&>span]:min-w-0"
        label={year}
        prev="Previous year"
        next="Next year"
        onPrev={() => onChange(year - 1)}
        onNext={() => onChange(year + 1)}
      />
      {today !== null && year !== today && (
        <Button variant="outline" className="h-10" onClick={() => onChange(today)}>
          Back to {today}
        </Button>
      )}
    </div>
  );
}

export function ReportView() {
  // The current year comes from the browser clock (the Worker runs in UTC).
  const [year, setYear] = useState<number | null>(null);
  const [today, setToday] = useState<number | null>(null);
  useEffect(() => {
    const y = new Date().getFullYear();
    setYear(reportYear(window.location.search, y));
    setToday(y);
  }, []);

  // Every query starts once the year is known, in the same render, so they go out as ONE batched request.
  const ready = year !== null;
  const me = trpc.account.me.useQuery(undefined, { enabled: ready });
  // Which currency's figures to show (only matters when clients are billed in more than one).
  const [picked, setPicked] = useState<string | null>(null);
  const report = trpc.report.annual.useQuery(
    { year: year ?? 2000, currency: isCurrency(picked) ? picked : undefined },
    { enabled: ready },
  );
  // Expenses (switched off in this release) are asked for in the same render as the report, so the page stays one request.
  const withExpenses = feature("expenses");
  const expenses = trpc.expense.list.useQuery(yearRange(year ?? 2000), { enabled: withExpenses && ready });
  const clients = trpc.clients.list.useQuery(undefined, { enabled: withExpenses && ready });
  const open = yearSectionFromHash(useLocationHash(), withExpenses);
  const [exporting, setExporting] = useState(false);
  const emailIt = trpc.report.email.useMutation();

  const withEmail = feature("reportEmail");
  if (year === null) return <ReportLoading />;
  const data = report.data;

  async function exportXlsx() {
    if (!data) return;
    setExporting(true);
    try {
      await downloadAnnualXlsx(
        data,
        {
          name: me.data?.business_name ?? me.data?.name ?? null,
          ein: me.data?.ein ?? null,
          currency: data.currency,
        },
        withExpenses ? expensesIn(expenses.data ?? [], data.currency, data.year).shown : undefined,
      );
    } catch (err) {
      toast.error(err instanceof Error ? `Export failed: ${err.message}` : "Export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  async function sendByEmail() {
    if (!data) return;
    try {
      const { to } = await emailIt.mutateAsync({ year: year ?? data.year, currency: data.currency });
      toast.success(`Sent to ${to}.`);
    } catch (err) {
      toastError(err, "Couldn't send the email.");
    }
  }

  return (
    <PageShell
      nav="report"
      title={<>Year summary · {year}</>}
      description="Your year at a glance, ready for your accountant or tax software."
      actions={
        <div className="flex w-full flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1 lg:w-auto">
          <YearStepper year={year} today={today} onChange={setYear} />
          {data && data.currencies.length > 1 && (
            <CurrencySelect value={data.currency} currencies={data.currencies} onChange={setPicked} />
          )}
          {/* The two actions share a row on a phone ("Email me this" is hidden in this release). */}
          <div className={`grid gap-2 sm:contents ${withEmail ? "grid-cols-2" : "grid-cols-1"}`}>
            <Button
              variant="outline"
              className="h-10 w-full sm:order-first sm:w-auto"
              onClick={exportXlsx}
              disabled={!data}
              busy={exporting}
              busyLabel="Exporting"
            >
              <Download />
              {exporting ? "Exporting…" : "Export Excel"}
            </Button>
            {withEmail && (
              <Button
                variant="outline"
                className="h-10 w-full sm:order-first sm:w-auto"
                onClick={sendByEmail}
                disabled={!data}
                busy={emailIt.isPending}
                busyLabel="Sending"
              >
                <Mail />
                {emailIt.isPending ? "Sending…" : "Email me this"}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {report.error ? (
        <p className="border-destructive/40 text-destructive rounded-lg border p-3 text-sm">
          Couldn't load the report: {report.error.message}
        </p>
      ) : report.isLoading || !data ? (
        <Skeleton className="h-96 w-full" />
      ) : (
        <ClientCurrency currency={data.currency}>
          {data.totals.entryCount === 0 && data.invoices.count === 0 && !withExpenses ? (
            <EmptyState className="py-14">
              {data.waitingMinutes > 0 ? (
                <DraftsWaiting lead={`No approved time in ${year} yet.`} minutes={data.waitingMinutes} />
              ) : (
                <>No time logged or invoices issued in {year}.</>
              )}
            </EmptyState>
          ) : (
            <>
              {data.currencies.length > 1 && <OneCurrencyNote currency={data.currency} />}
              <YearSplit
                data={data}
                year={year}
                open={open}
                expenses={
                  withExpenses && expenses.data
                    ? {
                        facts: expensesIn(expenses.data, data.currency, year).summary,
                        node: (
                          <ExpensesSection
                            year={year}
                            currency={data.currency}
                            receivedCents={data.received.totalCents}
                            rows={expenses.data}
                            clients={clients.data ?? []}
                          />
                        ),
                      }
                    : undefined
                }
              />
            </>
          )}
        </ClientCurrency>
      )}
    </PageShell>
  );
}
