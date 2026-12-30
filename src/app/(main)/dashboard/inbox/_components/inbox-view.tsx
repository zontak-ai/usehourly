"use client";

import { type RefObject, useEffect, useRef, useState } from "react";

import Link from "next/link";

import { TRPCClientError } from "@trpc/client";
import { CheckCheck, Inbox } from "lucide-react";

import type { EntryFormValues } from "@/components/day/entry-edit-form";
import { EmptyState } from "@/components/empty-state";
import { HeaderCard } from "@/components/header-card";
import { LoadFailed } from "@/components/load-failed";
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

import { FINISH_OPEN, InboxDraftRow } from "./inbox-draft-row";
import { InboxLogCard } from "./inbox-log-card";
import { InboxQuestions } from "./inbox-questions";
import { RejectSeveral } from "./inbox-reason";
import { InboxWeekCard } from "./inbox-week-card";

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/** A draft and the version of it the person saw, as a decision sends them. */
type DraftVersion = ReturnType<typeof approvable>[number];

/**
 * What is open, one at a time: a line's edit form, or the question before the rejection of a line, a day or all. The
 * versions are from when it was opened: the list can reload meanwhile, and the person decides on what they saw then.
 */
type OpenStep = { drafts: DraftVersion[] } & (
  | { kind: "edit" | "rejectLine" | "rejectAll" }
  | { kind: "rejectDay"; date: string }
);

/** What a decision did: read out politely, and shown as well when the person has to look again (`isWarning`). */
type Outcome = { text: string; isWarning?: boolean };
type DecisionVerb = "Approved" | "Rejected";

const decidedText = (verb: DecisionVerb, project: string | null, minutes: number) =>
  `${verb} ${draftProjectName(project)} ${formatDuration(minutes)}.`;

/** The outcome for several drafts: `done` of the `sent` ones were decided on. */
function severalOutcome(verb: DecisionVerb, done: number, sent: number): Outcome {
  if (done === sent) return { text: `${verb} ${done} ${done === 1 ? "draft" : "drafts"}.` };
  return {
    text: `${verb} ${done} of ${sent}. The others changed after this page loaded: check them again.`,
    isWarning: true,
  };
}

/** What a failed decision says, and the refusals after which its form or question closes: the line shows the draft now. */
type FailureRule = { text: string; closesOn: readonly string[] };
const APPROVAL_FAILED: FailureRule = { text: "Couldn't approve that.", closesOn: ["CONFLICT"] };
const REJECTION_FAILED: FailureRule = { text: "Couldn't reject that.", closesOn: ["CONFLICT", "BAD_REQUEST"] };

/** A reason as the server takes it: none when nothing was typed. */
const reasonOrNone = (typed: string) => typed.trim() || undefined;

/** Whether any draft of an open form or question still waits, for a day's question on that day. */
function isStillThere(step: OpenStep, days: DayGroup<InboxDraft>[]) {
  const shownDays = step.kind === "rejectDay" ? days.filter((day) => day.date === step.date) : days;
  return shownDays.some((day) => day.items.some((d) => step.drafts.some((opened) => opened.id === d.id)));
}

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
  const rejectDraft = trpc.entry.rejectDraft.useMutation();
  const rejectMany = trpc.entry.rejectMany.useMutation();
  const [isBusy, setIsBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [step, setStep] = useState<OpenStep | null>(null);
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
      utils.report.annual.invalidate(),
    ]);
  };

  /** `id` is the line decided on; none for a decision on several. */
  async function decide(send: () => Promise<Outcome>, failure: FailureRule, id?: string) {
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
      setStep(null);
      focusFirstOf([next]);
    } catch (err) {
      toastError(err, failure.text);
      // The server refused: the page may show an old version (CONFLICT, NOT_FOUND). Without a connection nothing is new.
      if (!isNetworkError(err)) await refresh();
      // The draft changed: the form still holds the old values, so the line shows the new ones instead.
      if (err instanceof TRPCClientError && failure.closesOn.includes(err.data?.code)) setStep(null);
      focusFirstOf([id, next]);
    } finally {
      setIsBusy(false);
    }
  }

  return {
    isBusy,
    outcome,
    /** The open form or question; null once all its drafts are gone (removed or decided on elsewhere). */
    open: step && isStillThere(step, days) ? step : null,
    openStep: setStep,
    close: () => setStep(null),
    approve: (draft: InboxDraft) =>
      decide(
        async () => {
          const [shown] = approvable([draft]);
          await approveDraft.mutateAsync(shown);
          return { text: decidedText("Approved", draft.project, draft.minutes) };
        },
        APPROVAL_FAILED,
        draft.id,
      ),
    /** `project` is the label of the project the draft is saved with. */
    saveAndApprove: (
      edited: DraftVersion,
      { projectId, date, minutes, note, reason }: EntryFormValues & { reason: string },
      project: string | null,
    ) =>
      decide(
        async () => {
          const edit = { projectId, date, minutes, note, reason: reasonOrNone(reason) };
          await editAndApprove.mutateAsync({ ...edited, ...edit });
          return { text: decidedText("Approved", project, minutes) };
        },
        APPROVAL_FAILED,
        edited.id,
      ),
    approveEvery: (drafts: readonly InboxDraft[]) =>
      decide(async () => {
        const shown = approvable(drafts);
        const { approved } = await approveAll.mutateAsync({ drafts: shown });
        return severalOutcome("Approved", approved, shown.length);
      }, APPROVAL_FAILED),
    /** `asked` is the version from when Reject was pressed; `draft` is the line, which names it. */
    reject: (asked: DraftVersion, draft: InboxDraft, reason: string) =>
      decide(
        async () => {
          await rejectDraft.mutateAsync({ ...asked, reason: reasonOrNone(reason) });
          return { text: decidedText("Rejected", draft.project, draft.minutes) };
        },
        REJECTION_FAILED,
        asked.id,
      ),
    rejectSeveral: (asked: DraftVersion[], reason: string) =>
      decide(async () => {
        const { rejected } = await rejectMany.mutateAsync({ drafts: asked, reason: reasonOrNone(reason) });
        return severalOutcome("Rejected", rejected, asked.length);
      }, REJECTION_FAILED),
  };
}

type Decisions = ReturnType<typeof useDecisions>;

/** One day's drafts, a line each, and at its foot the button that rejects them all when there are several. */
function DayCard({
  day,
  clients,
  decisions,
}: {
  day: DayGroup<InboxDraft>;
  clients: ClientWithProjects[] | undefined;
  decisions: Decisions;
}) {
  const { isBusy, open, openStep, close } = decisions;
  const name = dayFmt.format(fromISODate(day.date));
  const stopped = approvable(day.items);
  const isRejectingDay = open?.kind === "rejectDay" && open.date === day.date;
  const isOpenOn = (kind: "edit" | "rejectLine", id: string) => open?.kind === kind && open.drafts[0].id === id;
  return (
    <HeaderCard
      label={name}
      header={
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">{name}</h2>
          <span className={ROW_FIGURE}>{formatDuration(day.minutes)}</span>
        </div>
      }
    >
      <ul className="divide-foreground/10 divide-y">
        {day.items.map((d) => {
          const isEditing = isOpenOn("edit", d.id);
          const isRejecting = isOpenOn("rejectLine", d.id);
          return (
            <InboxDraftRow
              key={d.id}
              draft={d}
              project={projectWithClient(clients, d.project_id)}
              isEditing={isEditing}
              isRejecting={isRejecting}
              isOtherOpen={open !== null && !isEditing && !isRejecting}
              isBusy={isBusy}
              onEdit={() => openStep({ kind: "edit", drafts: approvable([d]) })}
              onAskReject={() => openStep({ kind: "rejectLine", drafts: approvable([d]) })}
              onCancel={close}
              onApprove={() => void decisions.approve(d)}
              onSave={(values, reason) => {
                if (!open) return; // only the line being edited has a form
                const label = editedProjectLabel(d, values.projectId, clients);
                void decisions.saveAndApprove(open.drafts[0], { ...values, reason }, label);
              }}
              onReject={(reason) => {
                if (open) void decisions.reject(open.drafts[0], d, reason);
              }}
            />
          );
        })}
      </ul>
      {(isRejectingDay || stopped.length > 1) && (
        <RejectSeveral
          name={`Reject day, ${name}`}
          count={isRejectingDay ? open.drafts.length : stopped.length}
          isOpen={isRejectingDay}
          isOff={isBusy || open !== null}
          isBusy={isBusy}
          onOpen={() => openStep({ kind: "rejectDay", date: day.date, drafts: stopped })}
          onCancel={close}
          onConfirm={(reason) => {
            if (open) void decisions.rejectSeveral(open.drafts, reason);
          }}
        >
          Reject day
        </RejectSeveral>
      )}
    </HeaderCard>
  );
}

/** Rejects every stopped draft on the page. It shows when they are on more than one day: else the day's button does it. */
function RejectAll({ days, decisions }: { days: DayGroup<InboxDraft>[]; decisions: Decisions }) {
  const { isBusy, open, openStep, close } = decisions;
  const stopped = days.map((day) => approvable(day.items)).filter((drafts) => drafts.length > 0);
  const isRejectingAll = open?.kind === "rejectAll";
  if (!isRejectingAll && stopped.length < 2) return null;
  const drafts = isRejectingAll ? open.drafts : stopped.flat();
  return (
    <RejectSeveral
      count={drafts.length}
      isOpen={isRejectingAll}
      isOff={isBusy || open !== null}
      isBusy={isBusy}
      onOpen={() => openStep({ kind: "rejectAll", drafts })}
      onCancel={close}
      onConfirm={(reason) => void decisions.rejectSeveral(drafts, reason)}
    >
      Reject all
    </RejectSeveral>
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
 * What waits for the person: the agent's open questions, then the drafts it logged, by day with their proof, to
 * approve or reject one by one or all at once.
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
  const decisions = useDecisions(days, page);
  const { isBusy, outcome, open } = decisions;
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
              variant={open ? "outline" : "primary"}
              className="h-10 px-4"
              // Off while a form or a question is open: approving its draft as it was would drop what is being typed.
              disabled={isBusy || open !== null || approvable(drafts).length === 0}
              title={open ? FINISH_OPEN : undefined}
              onClick={() => void decisions.approveEvery(drafts)}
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
              <EmptyState icon={Inbox} title="Nothing is waiting" className="py-14">
                <p>
                  Time your agent logs shows here, for you to check and approve. Questions it asks you show here too.
                </p>
                <p>
                  Without an agent, there is nothing to do here. You can connect one on{" "}
                  <Link href="/dashboard/agents" className="text-foreground inline-block py-1 font-medium underline">
                    Agents
                  </Link>
                  .
                </p>
              </EmptyState>
            )}
            {days.map((day) => (
              <DayCard key={day.date} day={day} clients={clients.data} decisions={decisions} />
            ))}
            <RejectAll days={days} decisions={decisions} />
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
