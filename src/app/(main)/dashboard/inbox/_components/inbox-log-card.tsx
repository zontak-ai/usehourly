import { HeaderCard } from "@/components/header-card";
import { Button } from "@/components/ui/button";
import { eventText, eventTime, type InboxEvent } from "@/lib/inbox";

const TITLE = "What the agents did";

/** The log of the agents' work and the person's decisions, newest first: a time and one sentence per event. Read only. */
export function InboxLogCard({
  events,
  today,
  hasMore,
  isLoadingMore,
  onMore,
}: {
  events: readonly InboxEvent[];
  /** Today in the browser's zone, YYYY-MM-DD. */
  today: string;
  /** Older events follow. */
  hasMore: boolean;
  isLoadingMore: boolean;
  /** Loads the next page. */
  onMore: () => void;
}) {
  return (
    <HeaderCard label={TITLE} header={<h2 className="text-base font-semibold">{TITLE}</h2>}>
      {events.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing yet. What your agents draft, ask and change shows here.</p>
      ) : (
        <ul className="divide-foreground/10 divide-y">
          {events.map((event) => (
            <li key={event.id} className="flex flex-col gap-0.5 py-2 text-sm first:pt-0 last:pb-0">
              <time dateTime={event.at} className="text-muted-foreground text-xs">
                {eventTime(event.at, today)}
              </time>
              <p className="[overflow-wrap:anywhere]">{eventText(event)}</p>
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <Button variant="outline" className="h-10" disabled={isLoadingMore} onClick={onMore}>
          Show more
        </Button>
      )}
    </HeaderCard>
  );
}
