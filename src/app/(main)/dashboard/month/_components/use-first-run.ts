"use client";

import { useEffect } from "react";

import { firstEntryLogged, isFirstRun } from "@/lib/first-entry";
import { trpc } from "@/lib/trpc";

/**
 * Whether Month shows only the first question: the account has no entry yet. `hasAny` starts with the page's first
 * batch. After the first log its cached answer becomes true, so another month with no time keeps the tools.
 */
export function useFirstRun(monthHasEntries: boolean): boolean {
  const utils = trpc.useUtils();
  const hasAny = trpc.entry.hasAny.useQuery();
  const hasEntries = hasAny.data;
  useEffect(() => {
    if (firstEntryLogged({ hasEntries, monthHasEntries })) utils.entry.hasAny.setData(undefined, true);
  }, [monthHasEntries, hasEntries, utils]);
  return isFirstRun({ hasEntries, monthHasEntries });
}
