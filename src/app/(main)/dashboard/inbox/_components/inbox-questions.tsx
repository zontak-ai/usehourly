"use client";

import { type RefObject, useEffect, useState } from "react";

import { HeaderCard } from "@/components/header-card";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/dates";
import type { InboxQuestion } from "@/lib/inbox";
import { isNetworkError } from "@/lib/offline-queue";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

/**
 * At least as high as the draft lines' buttons; a long answer wraps inside its button, which grows with it and keeps its
 * padding. `max-md:h-auto` is needed beside `h-auto`: Button's own size sets a fixed `max-md:h-10` on a phone.
 */
const BUTTON_CLASS =
  "h-auto max-md:h-auto min-h-10 max-w-full shrink whitespace-normal px-3 py-2 [overflow-wrap:anywhere]";

/** One open question: who asks, the day it is about, the question as plain text, its answers and Skip. */
export function InboxQuestionCard({
  question,
  isBusy,
  onAnswer,
  onSkip,
}: {
  question: InboxQuestion;
  /** An answer is being sent. */
  isBusy: boolean;
  onAnswer: (answer: string) => void;
  onSkip: () => void;
}) {
  const title = `${question.asked_by} asks`;
  return (
    <li data-question-id={question.id}>
      <HeaderCard
        label={`${title}: ${question.question}`}
        header={
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h2 className="min-w-0 text-base font-semibold [overflow-wrap:anywhere]">{title}</h2>
            {question.date && (
              <time dateTime={question.date} className="text-muted-foreground text-sm">
                {formatDate(question.date, "dayWithWeekday")}
              </time>
            )}
          </div>
        }
      >
        <p className="text-sm [overflow-wrap:anywhere]">{question.question}</p>
        <div className="flex flex-wrap gap-2">
          {question.answers.map((answer) => (
            <Button
              key={answer}
              variant="outline"
              className={BUTTON_CLASS}
              disabled={isBusy}
              onClick={() => onAnswer(answer)}
            >
              {answer}
            </Button>
          ))}
          <Button variant="ghost" className={BUTTON_CLASS} disabled={isBusy} onClick={onSkip}>
            Skip
          </Button>
        </div>
      </HeaderCard>
    </li>
  );
}

/**
 * The assistant's open questions as cards. It sends an answer or a skip, one at a time, and announces the result; render
 * it also without questions, so the result of the last one is still announced. Afterwards the focus goes to the next
 * card's first button; to the same card when it is still open; else to the page heading.
 */
export function InboxQuestions({
  questions,
  page,
}: {
  questions: readonly InboxQuestion[];
  /** The page's root, which holds the heading that takes the focus when no card is left. */
  page: RefObject<HTMLDivElement | null>;
}) {
  const utils = trpc.useUtils();
  const answerQuestion = trpc.question.answer.useMutation();
  const skipQuestion = trpc.question.skip.useMutation();
  const [isBusy, setIsBusy] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [focusOn, setFocusOn] = useState<{ questionId: string | undefined } | null>(null);

  useEffect(() => {
    if (!focusOn) return;
    const { questionId } = focusOn;
    const button =
      questionId &&
      page.current?.querySelector<HTMLElement>(`[data-question-id="${CSS.escape(questionId)}"] button:enabled`);
    (button || page.current?.querySelector<HTMLElement>("[data-page-heading]"))?.focus();
  }, [focusOn, page]);

  async function close(id: string, send: () => Promise<unknown>, done: string) {
    const at = questions.findIndex((q) => q.id === id);
    const next = questions[at + 1] ?? questions[at - 1];
    const focusFirstOpen = (ids: (string | undefined)[]) => {
      const open = new Set(utils.question.list.getData()?.open.map((q) => q.id));
      setFocusOn({ questionId: ids.find((q) => q !== undefined && open.has(q)) });
    };
    const refresh = () => {
      // Not awaited: the log refetches its loaded pages one after another. The focus and the count need only the questions.
      void utils.agentLog.list.invalidate();
      return utils.question.list.invalidate();
    };
    setIsBusy(true);
    setOutcome("");
    try {
      await send();
      await refresh();
      setOutcome(done);
      focusFirstOpen([next?.id]);
    } catch (err) {
      toastError(err, "Couldn't send that.");
      // The server refused: the question may be closed already. Without a connection nothing is new.
      if (!isNetworkError(err)) await refresh();
      focusFirstOpen([id, next?.id]);
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <>
      <div role="status" className="sr-only">
        {outcome}
      </div>
      {questions.length > 0 && (
        <ul aria-label="Questions" className="flex flex-col gap-3 sm:gap-5">
          {questions.map((q) => (
            <InboxQuestionCard
              key={q.id}
              question={q}
              isBusy={isBusy}
              onAnswer={(answer) =>
                void close(q.id, () => answerQuestion.mutateAsync({ id: q.id, answer }), `Answered: ${answer}`)
              }
              onSkip={() => void close(q.id, () => skipQuestion.mutateAsync({ id: q.id }), "Question skipped.")}
            />
          ))}
        </ul>
      )}
    </>
  );
}
