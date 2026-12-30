import Link from "next/link";

import { formatDuration } from "@/lib/duration";

/**
 * "+ 3:15 waiting" beside a month's figure: the time in that month's drafts, which the figure leaves out, as a link to
 * the Inbox where it is approved. Nothing without drafts.
 */
export function WaitingLink({ minutes, className = "" }: { minutes: number; className?: string }) {
  if (minutes <= 0) return null;
  return (
    <Link
      href="/dashboard/inbox"
      // At least 24px high (min-h-6), because it is pressed. The font is set here: a figure's own is large and bold.
      className={`text-foreground inline-flex min-h-6 items-center font-sans text-xs font-medium tracking-normal tabular-nums underline underline-offset-4 ${className}`}
    >
      + {formatDuration(minutes)} waiting
    </Link>
  );
}
