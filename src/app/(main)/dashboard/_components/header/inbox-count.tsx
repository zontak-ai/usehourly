"use client";

import { trpc } from "@/lib/trpc";

/**
 * How many drafts and open questions wait for the person, beside the Inbox link's word; nothing at zero or while either
 * list is not loaded, because a partial number would be wrong.
 */
export function InboxCount() {
  const inbox = trpc.entry.drafts.useQuery();
  const questions = trpc.question.list.useQuery();
  if (!inbox.data || !questions.data) return null;
  const count = inbox.data.drafts.length + questions.data.open.length;
  if (count === 0) return null;
  return (
    <>
      <span
        aria-hidden
        data-testid="inbox-count"
        className="bg-foreground/10 rounded-full px-1.5 font-mono text-[11px] leading-4 font-semibold tabular-nums"
      >
        {count > 99 ? "99+" : count}
      </span>
      <span className="sr-only"> {count} waiting</span>
    </>
  );
}
