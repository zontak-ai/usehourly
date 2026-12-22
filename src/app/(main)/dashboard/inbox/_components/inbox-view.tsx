"use client";

import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { CheckCheck, Inbox } from "lucide-react";

import type { EntryFormValues } from "@/components/day/entry-edit-form";
import { EmptyState } from "@/components/empty-state";
import { HeaderCard } from "@/components/header-card";
import { Notice } from "@/components/notice";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, fromISODate, startOfWeek } from "@/lib/dates";
import { formatDuration } from "@/lib/duration";
import { ROW_FIGURE } from "@/lib/figures";
import { approvable, draftProjectName, draftsByDay, type InboxDraft, nextToApprove } from "@/lib/inbox";
import { isNetworkError } from "@/lib/offline-queue";
import { type ClientWithProjects, projectWithClient } from "@/lib/optimistic-entries";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";
import { useToday } from "@/lib/use-today";
import type { DayGroup } from "@/lib/work-items";

import { InboxDraftRow } from "./inbox-draft-row";
import { InboxLogCard } from "./inbox-log-card";
import { InboxQuestions } from "./inbox-questions";
import { InboxWeekCard } from "./inbox-week-card";

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/** What a decision did: read out politely, and shown as well when the person has to look again (`isWarning`). */
type Outcome = { text: string; isWarning?: boolean };

const approvedText = (project: string | null, minutes: number) =>
  `Approved ${draftProjectName(project)} ${formatDuration(minutes)}.`;

/** The "Client / Project" label of an edited draft. An unchanged project keeps the draft's own: an archived one is not listed. */
function editedProjectLabel(draft: InboxDraft, projectId: string, clients: ClientWithProjects[] | undefined) {
  if (projectId === draft.project_id) return draft.project;
  const picked = projectWithClient(clients, projectId);
  return picked && `${picked.client.name} / ${picked.name}`;
}

/**
 * Sends the person's decisions on the drafts the page shows, one at a time, and refreshes what they change. Afterwards
 * the focus goes to the next line's Approve; to the same line when the decision failed; else to the page heading.
 */
function useDecisions(days: DayGroup<InboxDraft>[], page: RefObject<HTMLDivElement | null>) {
  const utils = trpc.useUtils();
  const approveDraft = trpc.entry.approveDraft.useMutation();
  const approveAll = trpc.entry.approveAll.useMutation();
  const editAndApprove = trpc.entry.editAndApprove.useMutation();
  const [isBusy, setIsBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusOn, setFocusOn] = useState<{ draftId: string | undefined } | null>(null);

  useEffect(() => {
    if (!focusOn) return;
    const { draftId } = focusOn;
    const line = draftId && page.current?.querySelector(`[data-draft-id="${CSS.escape(draftId)}"]`);
    const control = line ? line.querySelector<HTMLElement>("[data-approve]:enabled, input") : null;
    (control ?? page.current?.querySelector<HTMLElement>("[data-page-heading]"))?.focus();
  }, [focusOn, page]);

  const refresh = () => {
    // Not awaited: an infinite query refetches its loaded pages one after another, and the buttons must not wait for that.
    void utils.agentLog.list.invalidate();
    return Promise.all([
      utils.entry.drafts.invalidate(),
      utils.entry.list.invalidate(),
      utils.project.budgets.invalidate(),
      utils.project.totals.invalidate(),
      utils.invoice.unbilled.invalidate(),
    ]);
  };

  /** `id` is the line decided on; none for Approve all. */
  async function decide(send: () => Promise<Outcome>, id?: string) {
    const next = id === undefined ? null : nextToApprove(days, id);
    const focusFirstOf = (ids: (string | null | undefined)[]) => {
      const waiting = new Set(utils.entry.drafts.getData()?.drafts.map((d) => d.id));
      setFocusOn({ draftId: ids.find((d) => d != null && waiting.has(d)) ?? undefined });
    };
    setIsBusy(true);
    setOutcome(null);
    try {
      const done = await send();
      await refresh();
      setOutcome(done);
      setEditingId(null);
      focusFirstOf([next]);
    } catch (err) {
      toastError(err, "Couldn't approve that.");
      // The server refused: the page may show an old version (CONFLICT, NOT_FOUND). Without a connection nothing is new.
      if (!isNetworkError(err)) await refresh();
      focusFirstOf([id, next]);
    } finally {
      setIsBusy(false);
    }
  }

  return {
    isBusy,
    outcome,
    editingId,
    setEditingId,
    approve: (draft: InboxDraft) =>
      decide(async () => {
        const [shown] = approvable([draft]);
        await approveDraft.mutateAsync(shown);
        return { text: approvedText(draft.project, draft.minutes) };
      }, draft.id),
    /** `project` is the label of the project the draft is saved with. */
    saveAndApprove: (id: string, { projectId, date, minutes, note }: EntryFormValues, project: string | null) =>
      decide(async () => {
        await editAndApprove.mutateAsync({ id, projectId, date, minutes, note });
        return { text: approvedText(project, minutes) };
      }, id),
    approveEvery: (drafts: readonly InboxDraft[]) =>
      decide(async () => {
        const shown = approvable(drafts);
        const { approved } = await approveAll.mutateAsync({ drafts: shown });
        if (approved === shown.length) return { text: `Approved ${approved} ${approved === 1 ? "draft" : "drafts"}.` };
        return {
          text: `Approved ${approved} of ${shown.length}. The others changed after this page loaded: check them again.`,
          isWarning: true,
        };
      }),
  };
}

/** A part of the page that did not load, with its own Try again; the other parts keep working. */
function LoadFailed({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <Notice tone="danger" role="alert" className="flex flex-wrap items-center justify-between gap-2">
      {children}
      <Button variant="outline" className="h-10" onClick={onRetry}>
        Try again
      </Button>
    </Notice>
  );
}

/** The current Monday to Sunday, confirmed and waiting. */
function ThisWeek() {
  const today = useToday();
  const from = today ? startOfWeek(today) : "";
  const week = trpc.entry.list.useQuery(
    { from, to: from && addDays(from, 6) },
    { enabled: from !== "", refetchOnMount: "always" },
  );
  if (week.data) return <InboxWeekCard entries={week.data} />;
  if (week.isError) {
    return <LoadFailed onRetry={() => void week.refetch()}>Couldn't load this week's total.</LoadFailed>;
  }
  return <Skeleton className="h-36 w-full rounded-3xl" />;
}

/** What the agents did, a page at a time. Lines already loaded stay when a later load fails. */
function AgentLog() {
  const today = useToday();
  const log = trpc.agentLog.list.useInfiniteQuery(
    {},
    { getNextPageParam: (page) => page.nextCursor ?? undefined, refetchOnMount: "always" },
  );
  const retry = () => void (log.isFetchNextPageError ? log.fetchNextPage() : log.refetch());
  return (
    <>
      {log.data && today && (
        <InboxLogCard
          events={log.data.pages.flatMap((page) => page.items)}
          today={today}
          hasMore={log.hasNextPage}
          isLoadingMore={log.isFetchingNextPage}
          onMore={() => void log.fetchNextPage()}
        />
      )}
      {log.isError && <LoadFailed onRetry={retry}>Couldn't load what your agents did.</LoadFailed>}
      {!log.isError && !(log.data && today) && <Skeleton className="h-60 w-full rounded-3xl" />}
    </>
  );
}

/**
 * What waits for the person: the assistant's open questions, then the drafts it logged, by day with their proof, to
 * approve one by one or all at once.
 */
export function InboxView() {
  const page = useRef<HTMLDivElement>(null);
  const inbox = trpc.entry.drafts.useQuery(undefined, { refetchOnMount: "always" });
  const clients = trpc.clients.list.useQuery();
  const questions = trpc.question.list.useQuery(undefined, { refetchOnMount: "always" });
  const drafts = inbox.data?.drafts;
  const isNothingWaiting =
    !inbox.isError && !questions.isError && drafts?.length === 0 && questions.data?.open.length === 0;
  const days = draftsByDay(drafts ?? []);
  const isNothingDrawn = days.length === 0 && !questions.data?.open.length;
  const { isBusy, outcome, approve, saveAndApprove, approveEvery, ...form } = useDecisions(days, page);
  // An edited draft that is gone (removed elsewhere) has no form any more.
  const editing = drafts?.find((d) => d.id === form.editingId);
  const total = days.reduce((sum, day) => sum + day.minutes, 0);

  return (
    <div ref={page}>
      <PageShell
        nav="inbox"
        title={
          <span data-page-heading tabIndex={-1} className="outline-none">
            Inbox
          </span>
        }
        description={
          drafts &&
          drafts.length > 0 &&
          `${formatDuration(total)} waiting · ${drafts.length} ${drafts.length === 1 ? "draft" : "drafts"}`
        }
        descriptionOnPhone
        actions={
          drafts &&
          drafts.length > 0 && (
            <Button
              variant={editing ? "outline" : "primary"}
              className="h-10 px-4"
              // Off while a form is open: approving that draft as it was would drop what is being typed.
              disabled={isBusy || editing !== undefined || approvable(drafts).length === 0}
              title={editing ? "Save or cancel the open edit first" : undefined}
              onClick={() => void approveEvery(drafts)}
            >
              <CheckCheck /> Approve all
            </Button>
          )
        }
      >
        <div role="status" className={outcome?.isWarning ? "" : "sr-only"}>
          {outcome && (outcome.isWarning ? <Notice>{outcome.text}</Notice> : outcome.text)}
        </div>
        <div className="grid gap-3 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
          <div className="flex min-w-0 flex-col gap-3 sm:gap-5">
            {questions.isError && (
              <LoadFailed onRetry={() => void questions.refetch()}>Couldn't load your questions.</LoadFailed>
            )}
            <InboxQuestions questions={questions.data?.open ?? []} page={page} />
            {inbox.isError && <LoadFailed onRetry={() => void inbox.refetch()}>Couldn't load your drafts.</LoadFailed>}
            {(inbox.isPending || questions.isPending) && isNothingDrawn && (
              <Skeleton className="h-60 w-full rounded-3xl" />
            )}
            {isNothingWaiting && (
              <EmptyState className="flex flex-col items-center gap-2 py-14">
                <Inbox className="size-6" aria-hidden />
                <span className="font-medium text-foreground">Nothing is waiting</span>
                <span className="max-w-md">
                  Time your assistant logs shows here, for you to check and approve. Questions it asks you show here
                  too.
                </span>
              </EmptyState>
            )}
            {days.map((day) => {
              const name = dayFmt.format(fromISODate(day.date));
              return (
                <HeaderCard
                  key={day.date}
                  label={name}
                  header={
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-semibold text-base">{name}</h2>
                      <span className={ROW_FIGURE}>{formatDuration(day.minutes)}</span>
                    </div>
                  }
                >
                  <ul className="divide-y divide-foreground/10">
                    {day.items.map((d) => (
                      <InboxDraftRow
                        key={d.id}
                        draft={d}
                        project={projectWithClient(clients.data, d.project_id)}
                        isEditing={editing?.id === d.id}
                        isOtherEditing={editing !== undefined && editing.id !== d.id}
                        isBusy={isBusy}
                        onEdit={() => form.setEditingId(d.id)}
                        onCancelEdit={() => form.setEditingId(null)}
                        onApprove={() => void approve(d)}
                        onSave={(values) =>
                          void saveAndApprove(d.id, values, editedProjectLabel(d, values.projectId, clients.data))
                        }
                      />
                    ))}
                  </ul>
                </HeaderCard>
              );
            })}
          </div>
          <div className="flex min-w-0 flex-col gap-3 sm:gap-5">
            <ThisWeek />
            <AgentLog />
          </div>
        </div>
      </PageShell>
    </div>
  );
}
