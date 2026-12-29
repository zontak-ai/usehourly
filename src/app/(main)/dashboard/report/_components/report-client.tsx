"use client";

import { useEffect } from "react";

import dynamic from "next/dynamic";

import { Skeleton } from "@/components/ui/skeleton";
import { toISODate } from "@/lib/dates";
import { feature } from "@/lib/features";
import { reportYear, yearRange } from "@/lib/report-year";
import { readTotalsTab, summaryInput } from "@/lib/totals-address";
import { trpc } from "@/lib/trpc";

/** The Year summary's loading look: shown until the view loads, and by the view until it knows the year. */
export function ReportLoading() {
  return <Skeleton className="mx-auto h-96 w-full max-w-5xl" />;
}

// Rendered in the browser only (issue 280, step 2): its data comes through tRPC there anyway, and skipping the server
// render keeps the view out of the Worker. Never import `totals-view` or `report-view` statically here: that would put
// it back.
const TotalsView = dynamic(() => import("./totals-view").then((m) => m.TotalsView), {
  ssr: false,
  loading: () => <ReportLoading />,
});

export function ReportClient() {
  // The view arrives a moment after the frame, so the frame's own queries (clients.list) would go out alone. Starting
  // the view's queries here, in the same commit, keeps the page at ONE batched request; the view then reads the cache.
  // These prefetches must match the views' query inputs (report-view.tsx, period-totals.tsx), or a view asks again in a
  // late request. Do not import `expenses-section` here for its helpers: that puts view code back in the server bundle.
  const utils = trpc.useUtils();
  useEffect(() => {
    const { search, hash } = window.location;
    const tab = readTotalsTab(new URLSearchParams(search), hash, feature("expenses"));
    if (tab !== "tax") {
      void utils.totals.summary.prefetch(summaryInput(tab, toISODate(new Date())));
      return;
    }
    const year = reportYear(search, new Date().getFullYear());
    void utils.account.me.prefetch();
    void utils.report.annual.prefetch({ year });
    if (feature("expenses")) {
      void utils.expense.list.prefetch(yearRange(year));
      void utils.clients.list.prefetch();
    }
  }, [utils]);
  return <TotalsView />;
}
