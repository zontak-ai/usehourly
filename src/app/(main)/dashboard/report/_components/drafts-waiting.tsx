import Link from "next/link";

import { formatDuration } from "@/lib/duration";

/** What an empty Totals view says when drafts wait: `lead` is the view's own first sentence. */
export function DraftsWaiting({ lead, minutes }: { lead: string; minutes: number }) {
  return (
    <p>
      {lead}{" "}
      <Link href="/dashboard/inbox" className="text-foreground inline-block py-1 font-medium underline">
        {formatDuration(minutes)} is waiting in your Inbox
      </Link>
      .
    </p>
  );
}
