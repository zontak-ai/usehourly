"use client";

import Link from "next/link";

import { Square } from "lucide-react";
import { toast } from "sonner";

import { useRunningTimer, useStopTimer } from "@/components/timer-panel";
import { Button } from "@/components/ui/button";
import { UNDONE_TEXT, useUndoEntry } from "@/components/use-undo-entry";
import { playClick } from "@/lib/click-sound";
import { formatDuration } from "@/lib/duration";

/**
 * The running timer in the top bar of every signed-in page (issue 1333): the project over h:mm:ss, which opens Time, and
 * Stop. Nothing while no timer runs, and CSS hides it while the page draws the Time page's own timer (`timer-strip:`).
 * Stop saves the time at once; a toast says what was saved and offers Undo.
 */
export function TopbarTimer() {
  const { entry, text } = useRunningTimer();
  const { stopTimer, stopping } = useStopTimer();
  const { undo } = useUndoEntry();
  if (!entry) return null;

  async function onUndo(id: string) {
    if (await undo(id)) toast.success(UNDONE_TEXT);
  }

  async function onStop() {
    playClick("stop");
    const saved = await stopTimer();
    if (!saved) return;
    const where = `${saved.project.name} · ${saved.project.client.name}`;
    toast.success(`Saved ${formatDuration(saved.minutes)} · ${where}`, {
      action: { label: "Undo", onClick: () => void onUndo(saved.id) },
    });
  }

  return (
    <div data-topbar-timer className="timer-strip:hidden flex h-10 min-w-0 items-center gap-1">
      {/* No prefetch: the Time tab already fetches this page ahead of time. */}
      <Link
        href="/dashboard/month"
        prefetch={false}
        className="hover:bg-muted flex h-10 max-w-32 min-w-0 flex-col justify-center rounded-lg leading-tight sm:px-1 xl:max-w-56"
      >
        <span className="sr-only">
          Timer running: {entry.project.client.name} / {entry.project.name}
        </span>
        <span aria-hidden className="truncate text-xs">
          {entry.project.name}
        </span>
        <span
          role="timer"
          aria-live="off"
          className="font-mono text-xs font-semibold whitespace-nowrap tabular-nums sm:text-sm"
        >
          {text}
        </span>
      </Link>
      <Button
        type="button"
        variant="outline"
        aria-label="Stop timer"
        onClick={() => void onStop()}
        disabled={stopping}
        className="h-10 max-sm:w-10 max-sm:px-0"
      >
        <Square className="size-3.5" fill="currentColor" aria-hidden />
        <span className="max-sm:hidden">Stop</span>
      </Button>
    </div>
  );
}
