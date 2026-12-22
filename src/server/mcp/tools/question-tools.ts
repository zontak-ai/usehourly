import { z } from "zod";

import { askInput, CLOSED_LIST_LIMIT, MAX_OPEN_QUESTIONS } from "../../routers/question";
import { defineTool, type McpTool } from "./core";

/** Asking the person one short question and reading the answer. Offered only with agentInbox (tools.ts). */
export const QUESTION_TOOLS: McpTool[] = [
  defineTool({
    name: "ask_owner",
    title: "Ask the person a question",
    description: `Ask the person one short question with ready answers. It shows in their UseHourly Inbox, where they tap an answer or skip it. Use it only when you are unsure (time with no project, two possible clients), instead of guessing. Ask one question at a time; at most ${MAX_OPEN_QUESTIONS} can wait. The answer does not come back from this call: read it later with list_questions. An answer does not log or change any time by itself; do that with the other tools.`,
    access: "write",
    idempotent: false,
    input: askInput,
    run: (c, a) => c.question.ask(a),
  }),

  defineTool({
    name: "list_questions",
    title: "List questions and answers",
    description: `The questions asked with ask_owner and what the person did with them: 'open' still wait, oldest first; 'closed' are the last ${CLOSED_LIST_LIMIT} answered or skipped, newest first. It lists the whole account's questions, also those asked with another token (asked_by names it). Only the person can answer or skip, in the UseHourly app. A skipped question has no answer: do not ask it again.`,
    access: "read",
    idempotent: true,
    input: z.object({}),
    run: async (c) => {
      const { open, closed } = await c.question.list();
      return {
        open: open.map((q) => ({ ...q, asked_at: q.asked_at.toISOString() })),
        closed: closed.map((q) => ({
          ...q,
          asked_at: q.asked_at.toISOString(),
          closed_at: q.closed_at.toISOString(),
        })),
      };
    },
  }),
];
