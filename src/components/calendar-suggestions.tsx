"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { X } from "lucide-react";
import { toast } from "sonner";

import { useCalendarReads } from "@/components/calendar-reads";
import { GuideLink } from "@/components/guide-link";
import { HeaderCard } from "@/components/header-card";
import { SwipeArea } from "@/components/swipe-area";
import { Button } from "@/components/ui/button";
import { type CalendarRule, ruleToOffer, type SuggestProject, suggestionsForDay } from "@/lib/calendar-suggest";
import { formatDuration } from "@/lib/duration";
import { preloadGoogleIdentity } from "@/lib/google-identity";
import type { ClientWithProjects } from "@/lib/optimistic-entries";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const day = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
/** A connected calendar is read again when Today opens and the last read is older than this. */
const STALE_MS = 30 * 60 * 1000;

/**
 * "From your calendar" in Month's day panel, shown only once a calendar is connected (under Account > Your data): the
 * meetings of the day shown, each with a project (guessed from its title when it names one clearly), a one-tap Add that
 * logs it, and Skip. Nothing is added without a tap. The calendar is read in the browser and only recent meetings are
 * kept on this device.
 */
export function CalendarSuggestions({
  date,
  entries,
  clients,
}: {
  date: string;
  entries: readonly { note: string; minutes: number }[];
  clients: readonly ClientWithProjects[];
}) {
  const { cal, googleClientId, connectGoogle, refreshLink, pick } = useCalendarReads();
  const file = useRef<HTMLInputElement>(null);

  const projects: SuggestProject[] = useMemo(
    () => clients.flatMap((c) => c.projects.map((p) => ({ id: p.id, name: p.name, clientName: c.name }))),
    [clients],
  );
  const suggestions = useMemo(
    () => (cal.calendar ? suggestionsForDay(cal.calendar.events, date, projects, entries, cal.skipped, cal.rules) : []),
    [cal.calendar, date, projects, entries, cal.skipped, cal.rules],
  );

  // Once per visit: if a connected calendar was read a while ago, read it again so new meetings appear by themselves.
  const checkedStale = useRef(false);
  const staleRefresh = useRef(refreshLink);
  staleRefresh.current = refreshLink;
  const readAt = cal.calendar?.importedAt;
  useEffect(() => {
    if (checkedStale.current || !cal.link || readAt === undefined) return;
    checkedStale.current = true;
    if (Date.now() - readAt > STALE_MS) void staleRefresh.current(true);
  }, [cal.link, readAt]);

  // Refresh on a Google calendar opens Google's popup straight from the tap, so its script is fetched when the card shows.
  useEffect(() => {
    if (googleClientId && readAt !== undefined) preloadGoogleIdentity();
  }, [googleClientId, readAt]);

  const input = (
    <input
      ref={file}
      type="file"
      accept=".ics,text/calendar"
      className="sr-only"
      tabIndex={-1}
      aria-label="Choose calendar file"
      onChange={pick}
    />
  );

  // Not connected: nothing here. The ways to connect a calendar live under Account > Your data.
  if (!cal.calendar) return null;

  return (
    <HeaderCard
      label="From your calendar"
      // Tinted, so the meetings waiting to be logged do not melt into the timesheet card above.
      className="border-tint-edge bg-tint"
      header={
        <div className="flex items-center gap-2">
          <h2 className="font-semibold text-base">From your calendar</h2>
          <GuideLink topic="calendar-suggestions" label="Time entries from your calendar" />
        </div>
      }
    >
      {input}

      {suggestions.length === 0 ? (
        <p className="text-muted-foreground text-sm">No meetings to log for this day.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {suggestions.map((s) => (
            <SuggestionRow
              key={`${s.id}:${s.projectId ?? ""}`}
              suggestion={s}
              date={date}
              clients={clients}
              rules={cal.rules}
              onRule={cal.addRule}
              onSkip={() => cal.skip(s.id)}
            />
          ))}
        </ul>
      )}

      <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
        <span>
          {cal.calendar.name}, read {day.format(cal.calendar.importedAt)}.
        </span>
        <button
          type="button"
          className="py-1 underline"
          disabled={cal.busy}
          onClick={() =>
            cal.google && googleClientId ? connectGoogle() : cal.link ? refreshLink(false) : file.current?.click()
          }
        >
          {cal.busy ? "Reading…" : cal.link || (cal.google && googleClientId) ? "Refresh" : "Update"}
        </button>
        <button type="button" className="py-1 underline" onClick={cal.remove}>
          {cal.google ? "Disconnect" : "Remove calendar"}
        </button>
        {cal.rules.length > 0 && (
          <button type="button" className="py-1 underline" onClick={cal.forgetRules}>
            Forget {cal.rules.length === 1 ? "my meeting rule" : `my ${cal.rules.length} meeting rules`}
          </button>
        )}
      </p>
    </HeaderCard>
  );
}

function SuggestionRow({
  suggestion: s,
  date,
  clients,
  rules,
  onRule,
  onSkip,
}: {
  suggestion: ReturnType<typeof suggestionsForDay>[number];
  date: string;
  clients: readonly ClientWithProjects[];
  rules: readonly CalendarRule[];
  onRule: (rule: CalendarRule) => boolean;
  onSkip: () => void;
}) {
  const utils = trpc.useUtils();
  const create = trpc.entry.create.useMutation();
  const [projectId, setProjectId] = useState(s.projectId ?? "");

  async function add() {
    // Shared by the Add button and the swipe: a second swipe while the first is still being saved must not log it twice.
    if (!projectId || create.isPending) return;
    try {
      await create.mutateAsync({
        projectId,
        date,
        minutes: Math.min(s.minutes, 24 * 60),
        note: s.title,
        clientId: crypto.randomUUID(),
      });
      // Picked by hand: offer to remember it, one tap (the row leaves the list once it is logged, so a toast carries it).
      const word = ruleToOffer(s.title, projectId, s.projectId, rules);
      const project = clients.flatMap((c) => c.projects).find((p) => p.id === projectId);
      if (word && project) {
        toast.success(`Added. Always put “${word}” meetings on ${project.name}?`, {
          duration: 12_000,
          action: {
            label: "Always",
            onClick: () => {
              if (onRule({ word, projectId })) toast.success(`“${word}” meetings now go on ${project.name}.`);
              else toast.error("Couldn't keep that rule on this device.");
            },
          },
        });
      }
      await Promise.all([utils.entry.list.invalidate(), utils.project.budgets.invalidate()]);
    } catch (err) {
      toastError(err, "Couldn't add that.");
    }
  }

  return (
    <li className="py-3 first:pt-0 last:pb-0">
      {/* Swipe right to add the meeting (once a project is picked), left to skip it; the buttons do the same. */}
      <SwipeArea
        className="flex flex-col gap-2 sm:flex-row sm:items-center"
        onSwipe={(direction) => {
          if (direction === "left") return onSkip();
          if (!projectId) return toast.info("Pick a project first, then swipe right to add it.");
          void add();
        }}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-sm" title={s.title}>
            {s.title}
          </p>
          <p className="text-muted-foreground text-xs tabular-nums">
            {time.format(s.start)} · {formatDuration(s.minutes)}
            {s.rule && <> · your rule for “{s.rule}”</>}
          </p>
        </div>
        <select
          aria-label={`Project for ${s.title}`}
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
          className="h-10 rounded-lg border bg-card px-2 text-sm sm:max-w-48"
        >
          <option value="">Pick a project</option>
          {clients.map((c) => (
            <optgroup key={c.id} label={c.name}>
              {c.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <div className="flex gap-2">
          <Button type="button" size="sm" className="h-10" disabled={!projectId || create.isPending} onClick={add}>
            Add
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-10"
            onClick={onSkip}
            aria-label={`Skip ${s.title}`}
          >
            <X aria-hidden /> Skip
          </Button>
        </div>
      </SwipeArea>
    </li>
  );
}
