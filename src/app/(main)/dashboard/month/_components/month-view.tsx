"use client";

import { useMemo, useRef, useState } from "react";

import { useSearchParams } from "next/navigation";

import { periodSeed } from "@/components/day-editor";
import { MergeDaysPanel } from "@/components/merge-days-panel";
import { PageShell } from "@/components/page-shell";
import { useProjectFilter } from "@/components/project-filter";
import { useProjectLogos } from "@/components/project-logo";
import { Skeleton } from "@/components/ui/skeleton";
import { usePhone } from "@/components/use-page-size";
import { WaitingLink } from "@/components/waiting-link";
import { WorkItems } from "@/components/work-items";
import { writeAddress } from "@/components/write-address";
import { addDays, addMonths, fromISODate, monthBounds, monthGridBounds, startOfWeek } from "@/lib/dates";
import { missedDaysBetween } from "@/lib/day-nav";
import { formatDuration } from "@/lib/duration";
import { feature } from "@/lib/features";
import { defaultMonthDay, type MonthMode, readMonthAddress } from "@/lib/month-address";
import { buildSheet, dateRange, splitByState } from "@/lib/timesheet";
import { trpc } from "@/lib/trpc";
import { useToday } from "@/lib/use-today";

import { MonthCalendarTile, MonthLeftColumn } from "./month-calendar-tile";
import { MonthDayPanel } from "./month-day-panel";
import { MonthLoadingArea } from "./month-loading-area";
import { MonthSummary } from "./month-summary";
import { MonthExportMenu, MonthExportPanel, MonthToolbar, useExportChoice } from "./month-toolbar";
import { MonthTotals } from "./month-totals";
import { MonthWeekCard } from "./month-week-card";
import { QuickCreate } from "./quick-create";
import { useDaySelection } from "./use-day-selection";
import { useEntryDrag } from "./use-entry-drag";
import { useFirstRun } from "./use-first-run";
import { useMissedDays } from "./use-missed-days";
import { useMonthGoal } from "./use-month-goal";

/**
 * Month: the shown month's totals strip, then a bento grid from 768px. The calendar on the left (about 55%), and on the
 * right one day (today unless another was picked: ‹ › to step, Log time with the timer, its entries) over "This month",
 * or the whole month's list; the week card runs under both. The address holds the month, the day and the view. On a
 * phone the day comes first, then the calendar, "This month" and the week card.
 */
export function MonthView({ initialProject }: { initialProject?: string }) {
  const params = useSearchParams();
  const today = useToday();
  const [projectId, setProjectId] = useProjectFilter(initialProject);
  const dayRef = useRef<HTMLDivElement>(null);
  // Asked here, not in the day card: `usePhone` is false on its first render, and MonthView is mounted before any day is
  // drawn and stays mounted, so opening a day or a month never draws the wide order first.
  const phone = usePhone();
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
  // The month's figures count approved time only; the drafts' minutes are named beside them.
  const sheet = useMemo(() => buildSheet(shown.filter((e) => e.state !== "draft")), [shown]);
  const { waiting } = splitByState(shown);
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
  // Started with the first batch: the missed-day nudge and whether this is the first run.
  const missedNudge = useMissedDays(today);
  const firstRun = useFirstRun(!!entries.data?.length || !!running.data);
  trpc.project.budgets.useQuery(day ? monthBounds(day) : { from: "", to: "" }, { enabled: !!day });

  if (!address || !first || !today) return <Skeleton className="h-96 w-full" />;
  const mode: MonthMode = firstRun ? "day" : address.mode; // before the first entry only the day shows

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
    // Brings the day panel into view (on a phone it sits above the calendar). There it is often taller than the window,
    // and "nearest" would show its end, the entries: the start holds the day's name and the form. Instant on a phone,
    // because the new day is drawn just after the tap with another height, which could move the end of a smooth scroll.
    // In this handler and not in an effect on `phone`, so rotating the phone never scrolls the page.
    dayRef.current?.scrollIntoView(
      phone ? { block: "start", behavior: "instant" } : { block: "nearest", behavior: "smooth" },
    );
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
        firstRun ? undefined : (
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
        )
      }
      inlineDescription
      // With a project filter the header holds that project's hours, which the strip does not show: on a phone too.
      descriptionOnPhone
      // The month's name is on the calendar's stepper just below, so the title names the page instead of
      // saying the month twice.
      title="Monthly calendar"
      description={
        projectId ? (
          <>
            <span className="font-display text-foreground text-xl font-extrabold tabular-nums">
              {formatDuration(sheet.total)}
            </span>{" "}
            logged on this project <WaitingLink minutes={waiting} />
          </>
        ) : undefined
      }
    >
      <MonthTotals first={first} today={today} firstRun={firstRun} />
      {/* Both, so the day panel is seeded from the start (its own query would be a second request). */}
      <MonthLoadingArea isLoading={!entries.error && (entries.isLoading || nonBillableDays.isLoading)}>
        {entries.error ? (
          <p className="border-destructive/40 text-destructive rounded-lg border p-3 text-sm">
            Couldn't load this month: {entries.error.message}
          </p>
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

            {/* The bento shelf (2026-12-12, the owner's pick of three layouts): from 768px the tiles close into a
                rectangle. Left: the calendar, then "This month", which grows so both columns end level; right: the day;
                the week card runs under both. In the whole-month view the list is long, so the left column keeps its own
                height and stays in view (sticky). */}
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
                  today={today}
                  entries={entries.data}
                  goal={monthGoal}
                  dayTotals={sheet.dayTotals}
                  waitingMinutes={waiting}
                />
              </MonthLeftColumn>

              {/* The right column's last tile grows when the left column is the taller one, so both end on one line. */}
              <div
                ref={dayRef}
                className="order-2 flex min-w-0 scroll-mt-28 flex-col gap-4 max-md:order-first md:[&>*:last-child]:flex-1"
              >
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
                    formFirst={phone}
                  />
                ) : shown.length === 0 ? (
                  // Export stays reachable on an empty month: "Export a date range…" covers other months too.
                  <div className="bg-card flex items-center justify-between gap-2 rounded-3xl border p-4">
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
      </MonthLoadingArea>
    </PageShell>
  );
}
