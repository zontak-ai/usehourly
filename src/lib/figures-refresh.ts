import type { QueryClient } from "@tanstack/react-query";
import type { TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";

import type { AppRouter } from "@/server/routers/_app";

/**
 * Marks every figure that a change to time, money, rates or budgets can move as out of date, and the running timer: its
 * clock in the top bar stays on screen on every page, so a renamed project or client, a deleted entry or any other
 * confirmed change must reach it (issue 1333).
 */
export function markFiguresOutOfDate(queryClient: QueryClient): void {
  for (const path of [
    ["entry", "running"],
    ["timeStrip", "month"],
    ["totals"],
    ["invoice", "unbilled"],
    ["project", "totals"],
    ["project", "budgets"],
  ]) {
    void queryClient.invalidateQueries({ queryKey: [path] });
  }
}

/**
 * Marks the figures of the Time page strip (`timeStrip.month`), of Totals (`totals.*`) and of the Clients page, and the
 * running timer (`entry.running`), as out of date after every change the server confirms: entries, invoices, projects
 * and the currency all move them, and this one place sees every such call. On Clients these are `invoice.unbilled` (Not invoiced, the amounts in the list, the bill
 * bar), `project.totals` (This month, All time) and `project.budgets` (the budget bars, also shown on Time). Queries and
 * refused changes pass through untouched. The answer is not held back for the reload.
 */
export function refreshFiguresLink(queryClient: QueryClient): TRPCLink<AppRouter> {
  return () =>
    ({ op, next }) => {
      if (op.type !== "mutation") return next(op);
      return observable((observer) => {
        const sub = next(op).subscribe({
          next: (result) => {
            markFiguresOutOfDate(queryClient);
            observer.next(result);
          },
          error: (err) => observer.error(err),
          complete: () => observer.complete(),
        });
        return () => sub.unsubscribe();
      });
    };
}
