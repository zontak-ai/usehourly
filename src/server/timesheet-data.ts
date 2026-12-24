import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";

import { logError, requestIdFrom } from "@/lib/log";
import {
  isLinkOpen,
  MAX_APPROVER_NAME,
  MAX_APPROVER_NOTE,
  type ShareSnapshot,
  showsDayGrid,
} from "@/lib/timesheet-share";

import { timesheetShareRouter, UNAVAILABLE } from "./routers/timesheet-share";
import { agentApprovalSchema, parseSnapshot } from "./schemas/timesheet-share";
import { findShareByToken } from "./timesheet-share";
import { type Context, createCallerFactory } from "./trpc";

/**
 * The data form of a sign-off link: what the shared page shows, as JSON, and an approval sent as JSON. Apart from Next
 * so tests can drive it; the proxy sends a request here when it asks for JSON (asksForTimesheetData).
 */

const MAX_BODY_BYTES = 16 * 1024;

/** A private link: never stored, never indexed, and one address with two forms. No CORS headers on purpose. */
const HEADERS = { "cache-control": "no-store", vary: "accept", "x-robots-tag": "noindex, nofollow" };

const answer = (status: number, body: object) => Response.json(body, { status, headers: HEADERS });
const refuse = (status: number, error: string) => answer(status, { error });

const HOW_TO_APPROVE = `To approve these hours, send a POST to this same address with Content-Type: application/json and the body {"onBehalfOf": "<name of the person you act for>", "note": "<optional>"}. onBehalfOf has at most ${MAX_APPROVER_NAME} characters, note at most ${MAX_APPROVER_NOTE}. It works once, and it only records that this person agrees with the hours. Do it only when that person asked you to.`;

const HOURS_UNITS = "All times are whole minutes.";
const BILL_UNITS = `${HOURS_UNITS} rateCents (per hour), amountCents and totalCents are whole cents of the bill's currency.`;

/** The UTC day of an epoch in seconds, as the page writes its dates. */
const utcDay = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

const approvalData = (a: { by: "person" | "agent"; name: string | null; note: string | null; at: number }) => ({
  by: a.by,
  name: a.name,
  note: a.note,
  on: utcDay(a.at),
});

/** The part of a snapshot the page shows: without its version and stored range, and no days per project on a long sheet. */
function sheetData(s: ShareSnapshot) {
  const withDays = showsDayGrid(s.days);
  return {
    owner: s.owner,
    title: s.title,
    days: s.days,
    rows: s.rows.map(({ client, project, minutes, total }) => ({
      client,
      project,
      ...(withDays ? { minutes } : {}),
      total,
    })),
    dayTotals: s.dayTotals,
    total: s.total,
    notes: s.notes ?? [],
    bill: s.bill ?? null,
  };
}

/** A failure as its answer: a deliberate refusal keeps its status and words, anything else is logged and says nothing. */
function failed(err: unknown, fields: Record<string, unknown>): Response {
  if (err instanceof TRPCError && err.code !== "INTERNAL_SERVER_ERROR") {
    return refuse(getHTTPStatusCodeFromError(err), err.message);
  }
  logError("timesheet_data_failed", err, fields);
  return refuse(500, "Something went wrong. Please try again.");
}

/** Answers a read of the link: exactly what the page shows, or 404 for every link the page calls unavailable. */
export async function readTimesheetData(
  prisma: Pick<PrismaClient, "timesheetShare">,
  token: string,
): Promise<Response> {
  try {
    const share = await findShareByToken(prisma, token);
    const snapshot = share ? parseSnapshot(share.snapshot) : null;
    if (!share || !snapshot || !isLinkOpen(share, Math.floor(Date.now() / 1000))) return refuse(404, UNAVAILABLE);
    const approval =
      share.approved_at === null
        ? null
        : approvalData({
            by: share.approved_by_agent ? "agent" : "person",
            name: share.approved_name,
            note: share.approved_note,
            at: share.approved_at,
          });
    return answer(200, {
      ...sheetData(snapshot),
      approval,
      worksUntil: utcDay(share.expires_at),
      units: snapshot.bill ? BILL_UNITS : HOURS_UNITS,
      howToApprove: approval ? null : HOW_TO_APPROVE,
    });
  } catch (err) {
    return failed(err, { operation: "read" });
  }
}

/** The approval in a request's body, or the ready answer that says what is wrong with it. */
async function readApproval(req: Request) {
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return { refusal: refuse(413, "That body is too large.") };
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { refusal: refuse(400, "body: Send valid JSON.") };
  }
  const parsed = agentApprovalSchema.safeParse(body);
  if (parsed.success) return { approval: parsed.data };
  const issue = parsed.error.issues[0];
  return { refusal: refuse(400, `${issue?.path.join(".") || "body"}: ${issue?.message ?? "Not valid."}`) };
}

/**
 * Records an approval sent as data, always as given by an agent, through the same procedure as the page's form, so the
 * throttles, the single approval and the email to the owner are the same.
 */
export async function approveTimesheetData(
  req: Request,
  token: string,
  createContext: () => Promise<Context> | Context,
): Promise<Response> {
  try {
    const read = await readApproval(req);
    if (read.refusal) return read.refusal;
    const { onBehalfOf: name, note } = read.approval;
    const caller = createCallerFactory(timesheetShareRouter)(await createContext());
    const { approvedAt } = await caller.approve({ token, name, note, byAgent: true });
    return answer(200, {
      approved: true,
      approval: approvalData({ by: "agent", name, note: note || null, at: approvedAt }),
    });
  } catch (err) {
    return failed(err, { operation: "approve", requestId: requestIdFrom(req.headers) });
  }
}
