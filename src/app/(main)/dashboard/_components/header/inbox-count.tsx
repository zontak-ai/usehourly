"use client";

import { trpc } from "@/lib/trpc";

/**
 * How many drafts and open questions wait for the person, beside the Inbox link's word; nothing at zero or while either
 * list is not loaded, because a partial number would be wrong. Render it for that link only: the link is not in the
 * menus while agentInbox is off, so no request is sent then.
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
        className="rounded-full bg-foreground/10 px-1.5 font-mono font-semibold text-[11px] tabular-nums leading-4"
      >
        {count > 99 ? "99+" : count}
      </span>
      <span className="sr-only"> {count} waiting</span>
    </>
  );
}
