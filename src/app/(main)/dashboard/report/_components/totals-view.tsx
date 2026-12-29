"use client";

import { useEffect } from "react";

import { useSearchParams } from "next/navigation";

import { SegmentedSwitch } from "@/components/segmented-switch";
import { rereadLocationHash, useLocationHash } from "@/components/use-location-hash";
import { writeAddress } from "@/components/write-address";
import { feature } from "@/lib/features";
import { readTotalsTab, type TotalsTab } from "@/lib/totals-address";

import { PeriodTotals } from "./period-totals";
import { ReportView } from "./report-view";

const TABS: readonly (readonly [TotalsTab, string])[] = [
  ["month", "This month"],
  ["year", "This year"],
  ["all", "All time"],
  ["tax", "Tax year"],
];

/** The Totals page: the period switch, and under it the chosen period's figures or the tax year (the Year summary). */
export function TotalsView() {
  const params = useSearchParams();
  const hash = useLocationHash();
  const withExpenses = feature("expenses");
  const tab = readTotalsTab(params, hash, withExpenses);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new params object means a new address, also when only its #part changed.
  useEffect(() => {
    // On a menu press Next renders the new search params first and writes the address after that render, with no event.
    // The compiled hook does not read the address again by itself, so the old #part would keep Tax year open.
    if (window.location.hash.replace(/^#/, "") !== hash) {
      rereadLocationHash();
      return;
    }
    // An old section link (#clients) is named Tax year in the address: the phone's back link clears only the #part.
    const committed = new URLSearchParams(window.location.search);
    if (committed.has("year") || committed.get("period") === "tax") return;
    if (readTotalsTab(committed, window.location.hash, withExpenses) === "tax") {
      writeAddress({ period: "tax" }, "replace");
    }
  }, [params, hash, withExpenses]);

  function choose(next: TotalsTab) {
    // Pressing the open choice again must not drop the year an emailed link opened.
    if (next !== tab) writeAddress({ period: next, year: null }, "push");
  }

  return (
    <div className="w-full">
      <div className="mx-auto w-full max-w-6xl print:hidden">
        {/* On a phone each pill starts at its label's width and shares the free space: four equal quarters are too
            narrow for "This month". */}
        <SegmentedSwitch
          label="Period"
          options={TABS}
          value={tab}
          onChange={choose}
          className="w-fit max-sm:w-full max-sm:[&>button]:flex-auto max-sm:[&>button]:px-0.5"
        />
      </div>
      {/* The Year summary reads `?year=` only when it mounts, so another year in the address mounts it again. A picked
          currency must not carry over to a period that has none of it. */}
      {tab === "tax" ? <ReportView key={params.get("year") ?? ""} /> : <PeriodTotals key={tab} period={tab} />}
    </div>
  );
}
