"use client";

import { type ReactNode, useState } from "react";

import { Pencil } from "lucide-react";

import { EntryRow } from "@/components/day/entry-row";
import { HoursChip } from "@/components/hours-chip";
import { ListSearch } from "@/components/list-search";
import { NoDollar } from "@/components/no-dollar-icon";
import { PageNumbers } from "@/components/page-numbers";
import { ShowMore } from "@/components/show-more";
import { Button } from "@/components/ui/button";
import { useListPage } from "@/components/use-page-size";
import { DateBlock, ProjectGroups, WorkToolbar } from "@/components/work-filter";
import { fromISODate } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { savedId } from "@/lib/optimistic-entries";
import type { SheetEntry } from "@/lib/timesheet";
import { groupByDay, groupByProject, orderByProject, searchWorkItems, WORK_ITEMS_PAGE_SIZE } from "@/lib/work-items";

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/**
 * All entries of a period: searchable, grouped by day (with the day's total), 5 entries per page with numbered page buttons;
 * a phone shows the first 5 and "Show more" adds the next 5 below. Click a row to edit that day.
 * `period` words the empty state ("month", "week").
 */
export function WorkItems({
  entries,
  onOpenDay,
  period = "month",
  editInPlace = false,
  nonBillable,
  actions,
}: {
  entries: SheetEntry[];
  /** Opens a day: each day's date (a row above its entries on a phone, a leaf at their left from `sm`) is a button (Week picks the day, Month shows it in Day). */
  onOpenDay: (date: string) => void;
  period?: string;
  /** Edit an entry right where it sits in the list (no jump to the day editor). */
  editInPlace?: boolean;
  /** Dates marked non-billable: their header carries a badge. */
  nonBillable?: ReadonlySet<string>;
  /** Controls for this list, at the right of its title (Month: Export, which exports these entries). */
  actions?: ReactNode;
}) {
  // Edit day opens a DAY, not a list of entry ids. An entry just logged is first shown under a temporary id
  // ("pending-…") and takes its real id when the refetch after saving lands; a set of ids filled by an early click
  // would then lose the entry and close the form by itself. The day (its date) does not change, so the open forms
  // follow the day: an entry is open when its day is open and it was not closed on its own (Save, Cancel, Done).
  const [openDays, setOpenDays] = useState<ReadonlySet<string>>(new Set());
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (e: SheetEntry) => editInPlace && !e.started_at && openDays.has(e.date) && !closed.has(savedId(e.id));
  const editing: ReadonlySet<string> = new Set(entries.filter(isOpen).map((e) => e.id));
  // Every editable entry of the day is open: the day's button then shows "Done editing" and closes them.
  const dayEditing = (items: SheetEntry[]) => {
    const editable = items.filter((e) => !e.started_at);
    return editable.length > 0 && editable.every(isOpen);
  };
  const toggleDay = (date: string, items: SheetEntry[]) => {
    const ids = items.map((e) => savedId(e.id));
    if (dayEditing(items)) {
      setOpenDays((prev) => new Set([...prev].filter((d) => d !== date)));
    } else {
      setOpenDays((prev) => new Set([...prev, date]));
      setClosed((prev) => new Set([...prev].filter((id) => !ids.includes(id)))); // the ones closed earlier open again
    }
  };
  const stopEditing = (id: string) => setClosed((prev) => new Set([...prev, savedId(id)]));
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  // The list is by day (the default) or by project; both are the same entries, grouped differently.
  const [mode, setMode] = useState<"day" | "project">("day");

  const found = searchWorkItems(entries, query);
  const matches = mode === "project" ? orderByProject(found) : found;
  // 5 at a time on every screen: a page on a wide screen, a batch added below on a phone. The day and project totals
  // still count every match, so a day cut by the edge shows its whole total.
  const { view, phone } = useListPage(matches, page, WORK_ITEMS_PAGE_SIZE);
  const days = mode === "day" ? groupByDay(view.items, matches) : [];
  const byProject = mode === "project" ? groupByProject(view.items, matches) : [];

  // Nothing logged in this period: there is nothing to list, so the section is not shown at all (a search that finds
  // nothing still shows it, so the box stays to be cleared).
  if (entries.length === 0) return null;

  return (
    // On a phone the card is clipped, not only hidden: the focus on a form's time box must not scroll it sideways.
    <section
      aria-label={`All entries this ${period}`}
      className="bg-card overflow-hidden rounded-3xl border shadow-[var(--shadow-sheet)] max-sm:overflow-clip"
    >
      <header className="bg-band-2 flex flex-wrap items-center justify-between gap-2 px-3 py-3 sm:px-4">
        <div className={`flex min-w-0 items-center justify-between gap-2 ${actions ? "w-full" : "flex-1"}`}>
          <h2 className="text-base font-semibold">
            All entries this {period} <span className="text-foreground/75 text-sm font-normal">({matches.length})</span>
          </h2>
          {actions}
        </div>
        <ListSearch
          label="Search entries"
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1); // a new search always starts on its first page
          }}
          className={actions ? "w-full" : "w-full sm:w-64"}
        />
      </header>

      <WorkToolbar
        mode={mode}
        onMode={(next) => {
          setMode(next);
          setPage(1);
        }}
        projectId=""
      />

      <div className="flex flex-col gap-4 p-3 sm:p-4">
        {view.total === 0 ? (
          <p className="text-muted-foreground py-6 text-center text-sm">
            {query.trim() ? "Nothing matches that search." : `No entries this ${period}.`}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <ProjectGroups groups={byProject} editInPlace={editInPlace} editing={editing} onEditDone={stopEditing} />
            {days.map((g) => (
              <section
                key={g.date}
                aria-label={dayFmt.format(fromISODate(g.date))}
                className="grid grid-cols-1 gap-2 sm:grid-cols-[3.75rem_minmax(0,1fr)] sm:gap-4"
              >
                {/* The date is the label of the group: a row above the entries on a phone (the names get the width), a
                    small calendar leaf at their left from `sm`. */}
                <DateBlock date={g.date} onPick={onOpenDay} />
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h3 className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium">
                      <span className="sr-only">{dayFmt.format(fromISODate(g.date))}</span>
                      <HoursChip label="Total">
                        {formatDuration(g.minutes)}
                        {g.items.length === 1 && g.items[0].minutes === g.minutes && g.items[0].started_at ? " +" : ""}
                      </HoursChip>
                      {nonBillable?.has(g.date) && (
                        <span className="text-foreground/80 flex shrink-0 items-center gap-1 rounded-full border border-rose-600/40 px-2 py-0.5 text-xs font-medium dark:border-rose-400/40">
                          <NoDollar className="size-3" /> Non-billable
                        </span>
                      )}
                    </h3>
                    {/* Words, not just an icon: the entry cards below each have their own pencil, and this one edits the whole day.
                    A second click closes what the first opened. */}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 shrink-0"
                      aria-expanded={editInPlace ? dayEditing(g.items) : undefined}
                      onClick={() => (editInPlace ? toggleDay(g.date, g.items) : onOpenDay(g.date))}
                      aria-label={`${editInPlace && dayEditing(g.items) ? "Stop editing" : "Edit"} ${dayFmt.format(fromISODate(g.date))}`}
                      title={
                        editInPlace && dayEditing(g.items)
                          ? "Close the edit forms of this day"
                          : "Edit every entry of this day"
                      }
                    >
                      <Pencil /> {editInPlace && dayEditing(g.items) ? "Done editing" : "Edit day"}
                    </Button>
                  </div>
                  {/* The day is the card; its entries are rows in one list (cards group, rows list). Each row carries Edit and a ··· menu. */}
                  <ul className="divide-foreground/10 divide-y">
                    {g.items.map((e) => (
                      <EntryRow
                        // The card reads "start in edit mode" only when it is first shown, so a change of that flag (the
                        // day's Edit day button) must show a fresh card, or the button would do nothing.
                        // The key is the saved id, also while the entry is pending: the swap to the real id must not
                        // show a fresh card, or what was typed into its form in that moment is lost (issue 850).
                        key={`${savedId(e.id)}-${editInPlace && editing.has(e.id) ? "edit" : "view"}`}
                        entry={e}
                        bare
                        initialEditing={editInPlace && editing.has(e.id)}
                        onEditDone={() => stopEditing(e.id)}
                      />
                    ))}
                  </ul>
                </div>
              </section>
            ))}
          </div>
        )}

        {phone ? (
          <ShowMore page={view} size={WORK_ITEMS_PAGE_SIZE} onMore={setPage} />
        ) : (
          view.total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <p className="text-muted-foreground text-xs">
                Showing {view.from}–{view.to} of {view.total}
              </p>
              {view.pages > 1 && (
                <nav aria-label="Entry pages" className="ml-auto">
                  <PageNumbers page={view.page} pages={view.pages} onPage={setPage} />
                </nav>
              )}
            </div>
          )
        )}
      </div>
    </section>
  );
}
