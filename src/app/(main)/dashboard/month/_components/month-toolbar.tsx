"use client";

import { useState } from "react";

import { CalendarPlus } from "lucide-react";

import { ProjectFilter } from "@/components/project-filter";
import { SegmentedSwitch } from "@/components/segmented-switch";
import { ShareExportMenu, SharePanel, type SharePanelKind } from "@/components/share-export-menu";
import { Button } from "@/components/ui/button";
import { feature } from "@/lib/features";
import type { MonthMode } from "@/lib/month-address";
import type { SheetEntry } from "@/lib/timesheet";

const MODES: readonly (readonly [MonthMode, string])[] = [
  ["day", "Day"],
  ["month", "Month"],
];

/** Which Export form is open; a new menu choice (even the same one again) starts the form fresh. */
export function useExportChoice() {
  const [open, setOpen] = useState<{ kind: SharePanelKind; n: number } | null>(null);
  return {
    open,
    choose: (kind: SharePanelKind) => setOpen((o) => ({ kind, n: (o?.n ?? 0) + 1 })),
    close: () => setOpen(null),
  };
}
type ExportChoice = ReturnType<typeof useExportChoice>;

/**
 * Month's page-wide controls, on the page title's line (2026-12-12): the Day | Month switch and the project filter.
 * A control sits by what it changes (the owner): the filter changes the whole page (calendar, totals, the list), so it
 * stays up here; Export exports the list's entries, so it lives in the list's own header (`MonthExportMenu`). Below
 * 1280px the two wrap under the title and stay together at the right, over the column the switch changes. On a phone
 * the switch is full width, then the filter.
 */
export function MonthToolbar({
  mode,
  selectMode,
  projectId,
  onMode,
  onToggleSelectMode,
  onProjectId,
}: {
  mode: MonthMode;
  selectMode: boolean;
  projectId: string;
  onMode: (mode: MonthMode) => void;
  onToggleSelectMode: () => void;
  onProjectId: (id: string) => void;
}) {
  return (
    <div data-testid="timesheet-toolbar" className="flex w-full flex-wrap items-center justify-end gap-2 xl:w-auto">
      <SegmentedSwitch label="Show" options={MODES} value={mode} onChange={onMode} className="max-sm:w-full" />
      <div className="flex items-center gap-2 max-sm:w-full">
        <ProjectFilter className="h-10 max-sm:flex-1 sm:w-48" value={projectId} onChange={onProjectId} />
        {feature("multiDay") && (
          <Button
            variant={selectMode ? "default" : "outline"}
            className="h-10 max-sm:flex-1"
            onClick={onToggleSelectMode}
            aria-pressed={selectMode}
          >
            <CalendarPlus /> Add to several days
          </Button>
        )}
      </div>
    </div>
  );
}

/** Export, in the header of the month's list: this month's entries (after the filter) as Excel or CSV, or a range. */
export function MonthExportMenu({
  first,
  monthDays,
  shown,
  exportChoice,
}: {
  first: string;
  monthDays: string[];
  shown: SheetEntry[];
  exportChoice: ExportChoice;
}) {
  return (
    <ShareExportMenu
      className="h-9 border-foreground/25 bg-card dark:bg-card"
      entries={shown}
      days={monthDays}
      filename={`usehourly-${first.slice(0, 7)}.xlsx`}
      period="month"
      onPanel={exportChoice.choose}
    />
  );
}

/** The chosen Export form, over the month's list; moving to another period or project starts it fresh. */
export function MonthExportPanel({
  exportChoice,
  first,
  last,
  projectId,
}: {
  exportChoice: ExportChoice;
  first: string;
  last: string;
  projectId: string;
}) {
  const { open } = exportChoice;
  return (
    <SharePanel
      key={`${open?.n}:${first}:${last}:${projectId}`}
      panel={open?.kind ?? null}
      onClose={exportChoice.close}
      defaultFrom={first}
      defaultTo={last}
      projectId={projectId}
    />
  );
}
