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
  ["month", "Whole month"],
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
 * Month's controls (2026-12-12, toolbar B on the tiles canvas): the Day | Whole month switch, the project filter and
 * Export sit on the page title's line, as on Invoices, Clients and Year, so no control floats on a row of its own.
 * Below 1280px they wrap under the title and stay together at the right (2026-12-12, the owner: a switch pushed to
 * the left read as if it belonged to the calendar, but it changes the right column). On a phone the switch is full
 * width, then the filter and Export side by side.
 */
export function MonthToolbar({
  first,
  monthDays,
  shown,
  mode,
  selectMode,
  projectId,
  exportChoice,
  onMode,
  onToggleSelectMode,
  onProjectId,
}: {
  first: string;
  monthDays: string[];
  /** The month's entries after the project filter; undefined while still loading. */
  shown: SheetEntry[] | undefined;
  mode: MonthMode;
  selectMode: boolean;
  projectId: string;
  exportChoice: ExportChoice;
  onMode: (mode: MonthMode) => void;
  onToggleSelectMode: () => void;
  onProjectId: (id: string) => void;
}) {
  return (
    <div data-testid="timesheet-toolbar" className="flex w-full flex-wrap items-center justify-end gap-2 xl:w-auto">
      <SegmentedSwitch label="Show" options={MODES} value={mode} onChange={onMode} className="max-sm:w-full" />
      <div className="flex items-center gap-2 max-sm:w-full">
        <ProjectFilter className="h-10 max-sm:flex-1 sm:w-48" value={projectId} onChange={onProjectId} />
        <ShareExportMenu
          className="h-10 border-foreground/25 bg-card max-sm:flex-1 dark:bg-card"
          entries={shown}
          days={monthDays}
          filename={`usehourly-${first.slice(0, 7)}.xlsx`}
          period="month"
          onPanel={exportChoice.choose}
        />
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

/** The chosen Export form, in the page body under the header; moving to another period or project starts it fresh. */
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
