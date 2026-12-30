import { HeaderCard } from "@/components/header-card";
import { formatDuration } from "@/lib/duration";
import { ROW_FIGURE } from "@/lib/figures";
import { splitByState } from "@/lib/timesheet";

/** This week's total (the entries it is given), split into confirmed time and drafts that wait. Read only. */
export function InboxWeekCard({ entries }: { entries: readonly { state: string; minutes: number }[] }) {
  const { confirmed, waiting } = splitByState(entries);
  return (
    <HeaderCard
      label="This week"
      header={
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">This week</h2>
          <span data-testid="week-total" className={ROW_FIGURE}>
            {formatDuration(confirmed + waiting)}
          </span>
        </div>
      }
    >
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex items-baseline justify-between gap-2">
          <dt>Confirmed</dt>
          <dd className={ROW_FIGURE}>{formatDuration(confirmed)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt>Waiting</dt>
          <dd className={ROW_FIGURE}>{formatDuration(waiting)}</dd>
        </div>
      </dl>
    </HeaderCard>
  );
}
