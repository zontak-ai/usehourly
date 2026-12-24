import { Check } from "lucide-react";

import { formatDuration } from "@/lib/duration";
import { ROW_FIGURE } from "@/lib/figures";

type Draft = { project: string; note: string; proof: string; minutes: number; dot: string };

// Made-up clients. The header's total is the sum of these lines.
const DRAFTS: Draft[] = [
  {
    project: "Harbor Dental / Website",
    note: "Booking form: added the insurance step",
    proof: "3 commits, 1 pull request",
    minutes: 90,
    dot: "bg-chart-2",
  },
  {
    project: "Juniper Books / Newsletter",
    note: "December newsletter, second draft",
    proof: "Edited december-newsletter.md",
    minutes: 45,
    dot: "bg-chart-3",
  },
  {
    project: "Fable Labs / Mobile app",
    note: "Fixed the login screen on Android",
    proof: "2 commits, 14 tests passed",
    minutes: 90,
    dot: "bg-chart-4",
  },
];
const TOTAL = formatDuration(DRAFTS.reduce((sum, d) => sum + d.minutes, 0));

/**
 * The home page's hero drawing (issue 875): the Inbox with three drafts that wait for a yes. It is a picture, not a
 * control: "Approve" only looks like the Inbox's button, nothing moves, and the whole has one accessible name.
 */
export function InboxPicture() {
  return (
    <figure
      role="img"
      aria-label={`The Inbox in UseHourly: ${DRAFTS.length} drafts from an agent, ${TOTAL} in all, each with its proof, waiting for you to approve them`}
      className="bg-card w-full overflow-hidden rounded-2xl border shadow-[var(--shadow-sheet)]"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-5 py-4">
        <p className="font-display text-lg font-bold">Inbox</p>
        <p className="text-muted-foreground text-sm tabular-nums">
          {TOTAL} waiting · {DRAFTS.length} drafts
        </p>
      </div>
      <ul className="divide-y px-5">
        {DRAFTS.map((d) => (
          <li key={d.project} className="flex items-start justify-between gap-4 py-4 text-sm">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="flex items-baseline gap-2 font-medium">
                <span className={`size-2 shrink-0 rounded-full ${d.dot}`} />
                <span className="min-w-0">{d.project}</span>
              </p>
              <p>{d.note}</p>
              <p className="text-muted-foreground [overflow-wrap:anywhere]">Proof: {d.proof}</p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <span className={ROW_FIGURE}>{formatDuration(d.minutes)}</span>
              <span className="bg-background inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 font-medium">
                <Check className="size-4" /> Approve
              </span>
            </div>
          </li>
        ))}
      </ul>
    </figure>
  );
}
