"use client";

import { useEffect, useRef, useState } from "react";

import { CircleCheck, Square, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { formatDuration } from "@/lib/duration";
import { isNotFound, toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

/** After Stop the bar asks "keep or discard?" this long, then keeps the time and quietly goes away. */
const DECIDE_MS = 20_000;
/** A press on Start or Stop locks both for this long, so a double click cannot start and then stop (found 2026-10-23). */
export const TIMER_LOCK_MS = 1000;
/** Sent when a timer is stopped from anywhere (the bar or the add form's Start/Stop button). */
export const STOPPED_EVENT = "hourly:timer-stopped";

export type Stopped = { id: string; minutes: number; where: string; projectId?: string; note?: string };

function timerParts(totalSeconds: number) {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return { h, m, s, text: `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` };
}

/**
 * The running timer, the one source of every clock in the app: the query, a tick each second and the elapsed time.
 * `entry` is null when no timer runs. `seconds` (and `text`, as h:mm:ss) is the whole entry: the minutes a resumed
 * entry already had, plus this run (`runSeconds`).
 */
export function useRunningTimer() {
  const running = trpc.entry.running.useQuery();
  const [now, setNow] = useState(() => Date.now());
  const entry = running.data?.started_at ? running.data : null;

  useEffect(() => {
    if (!entry) return;
    // At once, not a second later: the clock in the top bar is mounted long before a timer starts.
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [entry]);

  const startedAt = entry?.started_at ? new Date(entry.started_at).getTime() : 0;
  const runSeconds = entry ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const seconds = (entry?.minutes ?? 0) * 60 + runSeconds;
  return { entry, now, startedAt, runSeconds, seconds, text: timerParts(seconds).text };
}

/**
 * Stopping the timer, the same way from every button: once per press (a second click while it saves does nothing), the
 * lists refresh, then the timer bar is told what was saved so it can ask "keep or discard?". When the server says that
 * no timer runs (it was stopped elsewhere), the timer and the day refresh too, so the clock here ends.
 */
export function useStopTimer() {
  const utils = trpc.useUtils();
  const stop = trpc.entry.stop.useMutation();
  const busy = useRef(false);
  const refresh = () => Promise.all([utils.entry.running.invalidate(), utils.entry.list.invalidate()]);
  /**
   * `minutesAgo` stops the timer at an earlier moment ("Still working?"); left out, it stops now. Gives back the stopped
   * entry, or null when a stop is already under way or it failed (the toast has said why), so a caller can go on only
   * once the time is saved (New invoice's "Stop it and include it").
   */
  async function stopTimer(minutesAgo?: number) {
    if (busy.current) return null;
    busy.current = true;
    try {
      const e = await stop.mutateAsync(minutesAgo ? { minutesAgo } : undefined);
      await refresh();
      const detail: Stopped = {
        id: e.id,
        minutes: e.minutes,
        where: `${e.project.name} · ${e.project.client.name}`,
        note: e.note,
        projectId: e.project_id,
      };
      window.dispatchEvent(new CustomEvent<Stopped>(STOPPED_EVENT, { detail }));
      return e;
    } catch (err) {
      toastError(err, "Couldn't stop the timer.");
      // Only this answer says that the clock shown here is out of date; another failure says nothing about the timer.
      if (isNotFound(err)) await refresh();
      return null;
    } finally {
      busy.current = false;
    }
  }
  return { stopTimer, stopping: stop.isPending };
}

/**
 * The timer bar above the add form. While a timer runs: a pulsing dot, the project and client, the elapsed h:mm:ss and
 * Stop (the day dial above already counts the running minutes; the tab title, written by `useTodayTimer`, shows the time
 * too). Once stopped, it does not vanish (the form below would jump up under the pointer): it stays in place and asks whether to keep the time
 * (already saved) or discard it, then keeps it on its own after a while.
 */
export function TimerPanel() {
  const utils = trpc.useUtils();
  const { entry, text } = useRunningTimer();
  const discard = trpc.entry.delete.useMutation();
  const { stopTimer, stopping } = useStopTimer();
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const lockedUntil = useRef(0);

  useEffect(() => {
    const onStopped = (e: Event) => {
      lockedUntil.current = Date.now() + TIMER_LOCK_MS;
      setStopped((e as CustomEvent<Stopped>).detail);
    };
    window.addEventListener(STOPPED_EVENT, onStopped);
    return () => window.removeEventListener(STOPPED_EVENT, onStopped);
  }, []);
  // A new timer replaces the question; after a while the time is simply kept.
  useEffect(() => {
    if (entry) setStopped(null);
  }, [entry]);
  useEffect(() => {
    if (!stopped) return;
    const id = setTimeout(() => setStopped(null), DECIDE_MS);
    return () => clearTimeout(id);
  }, [stopped]);

  async function onDiscard() {
    if (!stopped || Date.now() < lockedUntil.current) return;
    try {
      await discard.mutateAsync({ id: stopped.id });
      await Promise.all([
        utils.entry.list.invalidate(),
        utils.entry.drafts.invalidate(), // a timer an assistant started is a draft
      ]);
      setStopped(null);
      toast.success("Timer discarded. Nothing was saved.");
    } catch (err) {
      toastError(err, "Couldn't discard the time.");
    }
  }

  const shell =
    "flex min-h-[4.25rem] flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl bg-card px-4 py-3 shadow-[var(--shadow-sheet)] ring-1 ring-foreground/10";

  if (!entry && stopped) {
    return (
      <section aria-label="Timer stopped" className={shell}>
        <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
          <CircleCheck className="size-5 shrink-0" aria-hidden />
          <p role="status" className="min-w-0 text-sm">
            <span className="font-semibold">Stopped · {formatDuration(stopped.minutes)} saved</span>
            <span className="text-muted-foreground"> to {stopped.where}</span>
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onDiscard}
            disabled={discard.isPending}
            className="hover:border-foreground/40 inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors disabled:opacity-60"
          >
            <Trash2 className="size-4" aria-hidden />
            Discard
          </button>
          <button
            type="button"
            onClick={() => Date.now() >= lockedUntil.current && setStopped(null)}
            className="bg-foreground text-background inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold transition-opacity hover:opacity-90"
          >
            Keep
          </button>
        </div>
      </section>
    );
  }

  if (!entry) return null;

  return (
    // `data-timer-strip` hides the clock in the top bar while this one is on the page (globals.css).
    <section aria-label="Timer running" data-timer-strip className={shell}>
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-3">
        <span className="bg-amber size-2.5 shrink-0 animate-pulse rounded-full" aria-hidden />
        <div className="min-w-0">
          <p className="text-muted-foreground font-mono text-[11px] tracking-widest uppercase">Timer running</p>
          <p className="truncate font-medium">
            {entry.project.name}
            <span className="text-muted-foreground"> · {entry.project.client.name}</span>
          </p>
          {entry.note && <p className="text-muted-foreground line-clamp-1 text-xs break-words">{entry.note}</p>}
        </div>
      </div>
      <span role="timer" aria-live="off" className="font-display text-3xl leading-none font-extrabold tabular-nums">
        {text}
      </span>
      <button
        type="button"
        onClick={() => stopTimer()}
        disabled={stopping}
        className="group bg-muted hover:border-foreground/40 hover:bg-card inline-flex h-11 items-center gap-2 rounded-full border px-5 text-sm font-medium transition-colors disabled:opacity-60"
      >
        <span className="bg-amber-fill grid size-5 place-items-center rounded-full text-white dark:text-[var(--background)]">
          <Square className="size-2.5" fill="currentColor" aria-hidden />
        </span>
        Stop
      </button>
    </section>
  );
}
