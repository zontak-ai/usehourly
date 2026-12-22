import { Prisma, type PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { countRows, insertIfRoom } from "../quota-insert";
import { dateSchema } from "../schemas/dates";
import { featureProcedure, personProcedure, router } from "../trpc";

/** Most questions of one account that wait for the person at the same time. */
export const MAX_OPEN_QUESTIONS = 5;
/** Most characters in a question. */
const QUESTION_MAX = 200;
/** Most characters in one answer label. */
const ANSWER_MAX = 60;
/** Most ready answers a question offers. */
const MAX_ANSWERS = 3;
/** Most closed questions `list` returns. */
export const CLOSED_LIST_LIMIT = 50;

const ASSISTANT_ONLY = "Only an assistant can ask a question.";
const PERSON_ONLY = "Only you can answer or skip a question, in the app.";
const QUESTION_GONE = "Question not found.";
const QUESTION_CLOSED = "This question is already answered or skipped.";
const NOT_AN_ANSWER = "Choose one of the question's answers.";
const TOO_MANY_OPEN = `${MAX_OPEN_QUESTIONS} questions already wait for the person, and that is the limit. Ask again after one is answered or skipped.`;

/** Text without a line break: "." matches none, the Unicode line and paragraph separators included. */
const ONE_LINE = /^.*$/;

/** What an assistant sends with a question; also the input of the MCP tool ask_owner. */
export const askInput = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Write a question.")
    .max(QUESTION_MAX, `A question has at most ${QUESTION_MAX} characters.`)
    .regex(ONE_LINE, "A question is one line, with no line breaks.")
    .describe(`One short question in plain text, one line, at most ${QUESTION_MAX} characters`),
  answers: z
    .array(
      z
        .string()
        .trim()
        .min(1, "An answer can't be empty.")
        .max(ANSWER_MAX, `An answer has at most ${ANSWER_MAX} characters.`)
        .regex(ONE_LINE, "An answer is one line, with no line breaks."),
    )
    .min(1, "Give at least one answer.")
    .max(MAX_ANSWERS, `Give at most ${MAX_ANSWERS} answers.`)
    .refine((labels) => new Set(labels).size === labels.length, "Two answers are the same.")
    .describe(`1 to ${MAX_ANSWERS} different answers to choose from, each one line, at most ${ANSWER_MAX} characters`),
  date: dateSchema.optional().describe("The day the question is about, YYYY-MM-DD, if there is one"),
});

/** agent_questions.answers: a JSON array of labels. */
const storedAnswersSchema = z.array(z.string());
/** Rows the closing UPDATE returns. */
const closedRowsSchema = z.array(z.object({ id: z.string() }));

const SHOWN = { id: true, question: true, answers: true, date: true, asked_by: true, created_at: true } as const;
type ShownRow = Prisma.AgentQuestionGetPayload<{ select: typeof SHOWN }>;

const shapeQuestion = ({ created_at, answers, ...row }: ShownRow) => ({
  ...row,
  answers: storedAnswersSchema.parse(JSON.parse(answers)),
  asked_at: created_at,
});

type AccountCtx = { prisma: PrismaClient; userId: string };

/**
 * Closes one open question of the account with the chosen label, or with null (skipped). The UPDATE itself checks that
 * the question is still open, so of two calls at once exactly one succeeds. The labels never change after the insert, so
 * reading them first is safe. Count the rows returned, never a write count, and never retry the UPDATE.
 */
async function closeQuestion(ctx: AccountCtx, id: string, answer: string | null): Promise<{ id: string }> {
  const asked = await ctx.prisma.agentQuestion.findFirst({
    where: { id, user_id: ctx.userId },
    select: { answers: true },
  });
  if (!asked) throw new TRPCError({ code: "NOT_FOUND", message: QUESTION_GONE });
  if (answer !== null && !storedAnswersSchema.parse(JSON.parse(asked.answers)).includes(answer)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: NOT_AN_ANSWER });
  }
  const [closed] = closedRowsSchema.parse(
    await ctx.prisma.$queryRaw`UPDATE agent_questions SET answer = ${answer}, closed_at = ${new Date()}
      WHERE id = ${id} AND user_id = ${ctx.userId} AND closed_at IS NULL RETURNING id`,
  );
  if (!closed) throw new TRPCError({ code: "CONFLICT", message: QUESTION_CLOSED });
  return closed;
}

const closingProcedure = personProcedure(PERSON_ONLY);

/** An assistant's short questions to the person: the assistant asks and reads, only the person answers or skips. */
export const questionRouter = router({
  /** Saves one question under the calling token's name; BAD_REQUEST when MAX_OPEN_QUESTIONS already wait. */
  ask: featureProcedure("agentInbox")
    .input(askInput)
    .mutation(async ({ ctx, input }) => {
      if (ctx.loggedBy === undefined) throw new TRPCError({ code: "FORBIDDEN", message: ASSISTANT_ONLY });
      const id = await insertIfRoom(
        ctx.prisma,
        "agent_questions",
        {
          user_id: ctx.userId,
          asked_by: ctx.loggedBy,
          question: input.question,
          answers: JSON.stringify(input.answers),
          date: input.date ?? null,
        },
        {
          used: countRows("agent_questions", Prisma.sql`user_id = ${ctx.userId} AND closed_at IS NULL`),
          limit: MAX_OPEN_QUESTIONS,
        },
      );
      if (id === null) throw new TRPCError({ code: "BAD_REQUEST", message: TOO_MANY_OPEN });
      return { id };
    }),

  /**
   * The account's open questions, oldest first, and the CLOSED_LIST_LIMIT most recently closed, newest first. It covers
   * the whole account, not one token, so an assistant that reconnects with a new token still finds its answers.
   */
  list: featureProcedure("agentInbox").query(async ({ ctx }) => {
    const [open, closed] = await Promise.all([
      ctx.prisma.agentQuestion.findMany({
        where: { user_id: ctx.userId, closed_at: null },
        orderBy: [{ created_at: "asc" }, { id: "asc" }],
        select: SHOWN,
      }),
      ctx.prisma.agentQuestion.findMany({
        where: { user_id: ctx.userId, closed_at: { not: null } },
        orderBy: [{ closed_at: "desc" }, { id: "asc" }],
        take: CLOSED_LIST_LIMIT,
        select: { ...SHOWN, answer: true, closed_at: true },
      }),
    ]);
    return {
      open: open.map(shapeQuestion),
      closed: closed.map(({ answer, closed_at, ...row }) => ({
        ...shapeQuestion(row),
        status: answer === null ? ("skipped" as const) : ("answered" as const),
        answer,
        closed_at: z.date().parse(closed_at), // never null here: the query asks for closed rows only
      })),
    };
  }),

  /** Closes an open question with one of its own labels. */
  answer: closingProcedure
    .input(z.object({ id: z.string().min(1).max(64), answer: z.string() }))
    .mutation(({ ctx, input }) => closeQuestion(ctx, input.id, input.answer)),

  /** Closes an open question without an answer. */
  skip: closingProcedure
    .input(z.object({ id: z.string().min(1).max(64) }))
    .mutation(({ ctx, input }) => closeQuestion(ctx, input.id, null)),
});
