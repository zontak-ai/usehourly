"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useSearchParams } from "next/navigation";

import { ImportHint } from "@/components/day/import-hint";
import { periodSeed } from "@/components/day-editor";
import { MergeDaysPanel } from "@/components/merge-days-panel";
import { PageShell } from "@/components/page-shell";
import { useProjectFilter } from "@/components/project-filter";
import { useProjectLogos } from "@/components/project-logo";
import { Skeleton } from "@/components/ui/skeleton";
import { WorkItems } from "@/components/work-items";
import { addDays, addMonths, fromISODate, monthBounds, monthGridBounds, startOfWeek } from "@/lib/dates";
import { missedDaysBetween } from "@/lib/day-nav";
import { formatDuration } from "@/lib/duration";
import { feature } from "@/lib/features";
import { defaultMonthDay, type MonthMode, readMonthAddress } from "@/lib/month-address";
import { buildSheet, dateRange } from "@/lib/timesheet";
import { trpc } from "@/lib/trpc";
import { useToday } from "@/lib/use-today";

import { MonthCalendarTile, MonthLeftColumn } from "./month-calendar-tile";
import { MonthDayPanel } from "./month-day-panel";
import { MonthSummary } from "./month-summary";
import { MonthExportMenu, MonthExportPanel, MonthToolbar, useExportChoice } from "./month-toolbar";
import { MonthWeekCard } from "./month-week-card";
import { QuickCreate } from "./quick-create";
import { useDaySelection } from "./use-day-selection";
import { useEntryDrag } from "./use-entry-drag";
import { useMissedDays } from "./use-missed-days";
import { useMonthGoal } from "./use-month-goal";
import { writeAddress } from "./write-address";

/**
 * Month: a bento grid from 768px. The calendar on the left (about 55%), and on the right one day (today unless another
 * was picked: ‹ › to step, Log time with the timer, its entries) over "This month", or the whole month's list; the week
 * card runs under both. The address
 * holds the month, the day and the view. On a phone the calendar comes first, then the day and the week card.
 */
export function MonthView({ initialProject }: { initialProject?: string }) {
  const params = useSearchParams();
  const today = useToday();
  const [projectId, setProjectId] = useProjectFilter(initialProject);
  const dayRef = useRef<HTMLDivElement>(null);
  // Bumped when a day is picked, so the right side is brought into view (on a phone it sits under the calendar).
  const [picks, setPicks] = useState(0);
  useEffect(() => {
    if (picks) dayRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [picks]);
  // Quick-add mode: clicking day cells selects them instead of opening the day.
  const [selectMode, setSelectMode] = useState(false);
  const exportChoice = useExportChoice();
  const address = today ? readMonthAddress(params, today) : null;
  const first = address?.first ?? null;
  const selection = useDaySelection(first, setSelectMode);
  const { setPicked } = selection;
  // Dragging an entry of the day onto another day of the calendar moves it there.
  const drag = useEntryDrag();

  const last = first ? monthBounds(first).to : "";
  useProjectLogos(); // the project logos start with the first batch, not after the entries arrive
  // The whole grid, so a week's total counts all seven days; `shown` (this month only) feeds everything else.
  const grid = first ? monthGridBounds(first) : { from: "", to: "" };
  const entries = trpc.entry.list.useQuery(grid, { enabled: !!first });
  const nonBillableDays = trpc.entry.nonBillableDays.useQuery(grid, { enabled: !!first });
  const monthGoal = useMonthGoal({ first, last, today });
  const nonBillable = useMemo(() => new Set(nonBillableDays.data ?? []), [nonBillableDays.data]);
  const shownGrid = useMemo(
    () => (entries.data ?? []).filter((e) => !projectId || e.project_id === projectId),
    [entries.data, projectId],
  );
  const shown = useMemo(
    () => shownGrid.filter((e) => e.date >= (first ?? "") && e.date <= last),
    [shownGrid, first, last],
  );
  const sheet = useMemo(() => buildSheet(shown), [shown]);
  const gridSheet = useMemo(() => buildSheet(shownGrid), [shownGrid]);
  // From ALL entries (not the project filter), so "no hours" means no hours at all.
  const missed = useMemo(
    () =>
      new Set(
        today && first ? missedDaysBetween(entries.data ?? [], { from: startOfWeek(first), today }, nonBillable) : [],
      ),
    [entries.data, first, today, nonBillable],
  );
  const day =
    address && first && today
      ? (address.date ??
        defaultMonthDay(
          first,
          last,
          today,
          shown.map((e) => e.date),
        ))
      : "";
  // The day panel and its form ask for these; started here with the first batch (same keys), so the page stays ONE
  // request. The day's own entries come from the month's (`seed`).
  const running = trpc.entry.running.useQuery();
  // Today's extras (issue 676), started with the first batch: the missed-day nudge and the import hint.
  const missedNudge = useMissedDays(today);
  const hasAny = trpc.entry.hasAny.useQuery(undefined, { enabled: feature("importTime") });
  trpc.project.budgets.useQuery(day ? monthBounds(day) : { from: "", to: "" }, { enabled: !!day });

  if (!address || !first || !today) return <Skeleton className="h-96 w-full" />;
  const mode: MonthMode = address.mode;

  const gridDays = dateRange(grid.from, grid.to, addDays);
  const weeks = Array.from({ length: gridDays.length / 7 }, (_, i) => gridDays.slice(i * 7, i * 7 + 7));
  const monthDays = dateRange(first, last, addDays);
  const inMonth = (d: string) => d >= first && d <= last;
  const shownPicked = selection.resolve(weeks, inMonth);

  const thisMonth = `${today.slice(0, 7)}-01`;
  // Today and this month are left out of the address, so they follow the clock: a tab left open overnight opens the
  // new today (and its month) the next morning, while a picked past day or month stays (issue 686).
  const dayAddress = (d: string) => (d === today ? { month: null, date: null } : { month: d.slice(0, 7), date: d });
  const pickDay = (d: string) => {
    writeAddress({ ...dayAddress(d), view: null }, "push");
    setPicks((n) => n + 1);
  };
  // ‹ › on the day: the day before or after; past the month's edge that month opens.
  const stepDay = (delta: number) => writeAddress(dayAddress(addDays(day, delta)), "replace");
  const goMonth = (f: string) => writeAddress({ month: f === thisMonth ? null : f.slice(0, 7), date: null }, "replace");
  // The day stays in the address when switching to the whole month, so Day comes back to it.
  const setMode = (m: MonthMode) => writeAddress({ ...dayAddress(day), view: m === "month" ? "month" : null }, "push");

  return (
    <PageShell
      nav="month"
      onSwipe={
        feature("swipe")
          ? (direction) =>
              mode === "day"
                ? stepDay(direction === "left" ? 1 : -1)
                : goMonth(addMonths(first, direction === "left" ? 1 : -1))
          : undefined
      }
      actions={
        <MonthToolbar
          mode={mode}
          selectMode={selectMode}
          projectId={projectId}
          onMode={setMode}
          onToggleSelectMode={() => {
            setSelectMode((on) => !on);
            setPicked(new Set());
          }}
          onProjectId={setProjectId}
        />
      }
      inlineDescription
      // The month's total is the page's key figure: shown on a phone too.
      descriptionOnPhone
      // The month's name is on the calendar's stepper just below, so the title names the page instead of
      // saying the month twice.
      title="Monthly calendar"
      description={
        <>
          <span className="font-display font-extrabold text-foreground text-xl tabular-nums">
            {formatDuration(sheet.total)}
          </span>{" "}
          logged
        </>
      }
    >
      <ImportHint
        hasEntries={hasAny.data}
        weekLoaded={!!entries.data}
        weekHasEntries={(entries.data?.length ?? 0) > 0 || !!running.data}
      />

      {entries.error ? (
        <p className="rounded-lg border border-destructive/40 p-3 text-destructive text-sm">
          Couldn't load this month: {entries.error.message}
        </p>
      ) : entries.isLoading || nonBillableDays.isLoading ? (
        // Both, so the day panel is seeded from the start (its own query would be a second request).
        <Skeleton className="h-96 w-full" />
      ) : (
        <>
          {selectMode && feature("multiDay") && (
            <QuickCreate
              dates={[...shownPicked].sort()}
              entries={shown}
              onSelectWeekdays={() =>
                setPicked(new Set(monthDays.filter((d) => ![0, 6].includes(fromISODate(d).getDay()))))
              }
              onClear={() => setPicked(new Set())}
              onDone={() => setPicked(new Set())}
              onExit={() => {
                setSelectMode(false);
                setPicked(new Set());
              }}
            />
          )}

          {/* The bento shelf (2026-12-12, the owner's pick of three layouts): from 768px the tiles close into a rectangle.
              Left: the calendar, then "This month", which grows so both columns end level; right: the day; the week card
              runs under both. In the whole-month view the list is long, so the left column keeps its own height and
              stays in view (sticky). */}
          <div className="grid gap-4 md:grid-cols-[minmax(0,11fr)_minmax(0,9fr)]">
            <MonthLeftColumn sticky={mode !== "day"}>
              <MonthCalendarTile
                first={first}
                thisMonth={thisMonth}
                goMonth={goMonth}
                weeks={weeks}
                today={today}
                dayTotals={gridSheet.dayTotals}
                rows={gridSheet.rows}
                inMonth={inMonth}
                openDay={day}
                selectMode={selectMode && feature("multiDay")}
                rangeSelect={feature("multiDay")}
                selection={selection}
                shownPicked={shownPicked}
                nonBillable={nonBillable}
                missed={missed}
                drag={drag}
                onOpenDay={pickDay}
              />
              <MonthSummary
                month={{ first, last }}
                entries={entries.data}
                goal={monthGoal}
                dayTotals={sheet.dayTotals}
              />
            </MonthLeftColumn>

            {/* The right column's last tile grows when the left column is the taller one, so both end on one line. */}
            <div ref={dayRef} className="order-2 flex min-w-0 scroll-mt-28 flex-col gap-4 md:[&>*:last-child]:flex-1">
              {mode === "month" && (
                <MonthExportPanel exportChoice={exportChoice} first={first} last={last} projectId={projectId} />
              )}
              {mode === "day" ? (
                <MonthDayPanel
                  day={day}
                  today={today}
                  projectId={projectId}
                  seed={periodSeed(entries, nonBillableDays)}
                  missed={missedNudge}
                  drag={drag}
                  onStep={stepDay}
                  onPick={pickDay}
                />
              ) : shown.length === 0 ? (
                // Export stays reachable on an empty month: "Export a date range…" covers other months too.
                <div className="flex items-center justify-between gap-2 rounded-3xl border bg-card p-4">
                  <p className="text-muted-foreground text-sm">No entries this month.</p>
                  <MonthExportMenu first={first} monthDays={monthDays} shown={shown} exportChoice={exportChoice} />
                </div>
              ) : (
                // Keyed by month + project so a new view starts on page 1 with a clear search.
                <WorkItems
                  key={`${first}-${projectId}`}
                  entries={shown}
                  onOpenDay={pickDay}
                  period="month"
                  editInPlace
                  nonBillable={nonBillable}
                  actions={
                    <MonthExportMenu first={first} monthDays={monthDays} shown={shown} exportChoice={exportChoice} />
                  }
                />
              )}
            </div>

            {mode === "day" && <MonthWeekCard day={day} entries={shownGrid} />}
          </div>
          {feature("merge") && <MergeDaysPanel entries={shown} />}
        </>
      )}
    </PageShell>
  );
}
