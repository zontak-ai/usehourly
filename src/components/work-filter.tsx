"use client";

import { EntryRow } from "@/components/day/entry-row";
import { HoursChip } from "@/components/hours-chip";
import { useProjectShade } from "@/components/project-logo";
import { SegmentedSwitch } from "@/components/segmented-switch";
import { WaitingLink } from "@/components/waiting-link";
import { fromISODate } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { savedId } from "@/lib/optimistic-entries";
import type { SheetEntry } from "@/lib/timesheet";
import type { ProjectGroup } from "@/lib/work-items";

export type WorkFilterProject = { projectId: string; project: string; client: string; color: string; total: number };

/** A bar of chips, one per project with its hours: "All" plus each project. A chosen chip narrows the list and the page. */
export function WorkFilter({
  projects,
  projectId,
  onProjectId,
}: {
  projects: WorkFilterProject[];
  projectId: string;
  onProjectId: (id: string) => void;
}) {
  const shade = useProjectShade();
  const chip = (on: boolean) =>
    `inline-flex min-h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-sm ring-1 transition-colors ${
      on ? "bg-foreground/10 font-semibold ring-2 ring-amber" : "bg-card ring-foreground/15 hover:bg-muted"
    }`;
  return (
    <fieldset
      aria-label="Filter by project"
      className="m-0 -mx-1 flex [scrollbar-width:thin] gap-2 overflow-x-auto border-0 px-1 py-1.5"
    >
      <button
        type="button"
        aria-pressed={projectId === ""}
        onClick={() => onProjectId("")}
        className={chip(projectId === "")}
      >
        All projects
      </button>
      {projects.map((p) => {
        const on = p.projectId === projectId;
        return (
          <button
            key={p.projectId}
            type="button"
            aria-pressed={on}
            onClick={() => onProjectId(on ? "" : p.projectId)}
            className={chip(on)}
          >
            <span
              aria-hidden
              className="size-2.5 rounded-full"
              style={{ backgroundColor: shade(p.projectId, p.color) }}
            />
            {p.project}
            <span className="text-foreground/70 font-mono text-xs tabular-nums">{formatDuration(p.total)}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

/** The switch between the two ways to read the list: by day or by project. */
export function WorkModeSwitch({
  mode,
  onMode,
}: {
  mode: "day" | "project";
  onMode: (mode: "day" | "project") => void;
}) {
  return (
    <SegmentedSwitch
      label="Group the list"
      options={[
        ["day", "By day"],
        ["project", "By project"],
      ]}
      value={mode}
      onChange={onMode}
    />
  );
}

/** The list grouped by project: each project with its total, then its entries newest first, each row starting with its day. */
export function ProjectGroups({
  groups,
  editInPlace,
  editing,
  onEditDone,
}: {
  groups: ProjectGroup<SheetEntry>[];
  editInPlace: boolean;
  editing: ReadonlySet<string>;
  onEditDone: (id: string) => void;
}) {
  const shade = useProjectShade();
  return groups.map((g) => (
    <section key={g.projectId} aria-label={`${g.project} · ${g.client}`} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3 px-1">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: shade(g.projectId, g.color) }}
          />
          <span className="truncate">
            {g.project} <span className="text-muted-foreground font-normal">· {g.client}</span>
          </span>
        </h3>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-2">
          <WaitingLink minutes={g.waiting} />
          <HoursChip label="Total">{formatDuration(g.minutes)}</HoursChip>
        </div>
      </div>
      <ul className="divide-foreground/10 divide-y">
        {g.items.map((e) => (
          <EntryRow
            key={`${savedId(e.id)}-${editInPlace && editing.has(e.id) ? "edit" : "view"}`}
            entry={e}
            bare
            lead="date"
            initialEditing={editInPlace && editing.has(e.id)}
            onEditDone={() => onEditDone(e.id)}
          />
        ))}
      </ul>
    </section>
  ));
}

/** The bar above the list: the By day / By project switch, a line saying the order, and the project chips when there are several. */
export function WorkToolbar({
  mode,
  onMode,
  projects,
  projectId,
  onProjectId,
}: {
  mode: "day" | "project";
  onMode: (mode: "day" | "project") => void;
  projects?: WorkFilterProject[];
  projectId: string;
  onProjectId?: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-4 border-b px-3 py-4 sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <WorkModeSwitch mode={mode} onMode={onMode} />
        <p className="text-muted-foreground text-xs">
          {mode === "day" ? "Newest day first." : "The project with the most approved time first."}
        </p>
      </div>
      {projects && projects.length > 1 && onProjectId && (
        <WorkFilter projects={projects} projectId={projectId} onProjectId={onProjectId} />
      )}
    </div>
  );
}

const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short" });
const longDayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/**
 * A day's date: weekday, day number, month. On a phone it is a heading row above the day's entries; from `sm` it is a
 * small calendar leaf that stays in view while the day's rows scroll past. With `onPick` it is a button that opens that
 * day.
 */
export function DateBlock({ date, onPick }: { date: string; onPick?: (date: string) => void }) {
  const d = fromISODate(date);
  const leaf =
    "flex w-full items-center rounded-2xl bg-muted ring-1 ring-foreground/10 max-sm:min-h-10 max-sm:gap-2 max-sm:px-3 sm:sticky sm:top-32 sm:flex-col sm:py-2 sm:text-center";
  const small = "text-foreground/70 font-mono text-[10px] tracking-widest uppercase max-sm:text-xs";
  const face = (
    <>
      <span className={small}>{weekdayFmt.format(d)}</span>
      <span className="font-display text-2xl leading-none font-extrabold tabular-nums max-sm:text-base">
        {d.getDate()}
      </span>
      <span className={small}>{monthFmt.format(d)}</span>
    </>
  );
  if (!onPick) {
    return (
      <div aria-hidden className="self-start">
        <div className={leaf}>{face}</div>
      </div>
    );
  }
  return (
    <div className="self-start">
      <button
        type="button"
        onClick={() => onPick(date)}
        aria-label={`Open ${longDayFmt.format(d)}`}
        className={`${leaf} hover:bg-foreground/10 focus-visible:outline-ring cursor-pointer transition-colors focus-visible:outline-2`}
      >
        {face}
      </button>
    </div>
  );
}
