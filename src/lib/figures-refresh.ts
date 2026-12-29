import type { QueryClient } from "@tanstack/react-query";
import type { TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";

import type { AppRouter } from "@/server/routers/_app";

/**
 * Marks the figures of the Time page strip (`timeStrip.month`) and of Totals (`totals.*`) as out of date after every
 * change the server confirms: entries, invoices, projects and the currency all move them, and this one place sees every
 * such call. Queries and refused changes pass through untouched. The answer is not held back for the reload.
 */
export function refreshFiguresLink(queryClient: QueryClient): TRPCLink<AppRouter> {
  return () =>
    ({ op, next }) => {
      if (op.type !== "mutation") return next(op);
      return observable((observer) => {
        const sub = next(op).subscribe({
          next: (result) => {
            void queryClient.invalidateQueries({ queryKey: [["timeStrip", "month"]] });
            void queryClient.invalidateQueries({ queryKey: [["totals"]] });
            observer.next(result);
          },
          error: (err) => observer.error(err),
          complete: () => observer.complete(),
        });
        return () => sub.unsubscribe();
      });
    };
}
