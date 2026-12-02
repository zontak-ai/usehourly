import type { InvoiceLine } from "./invoice";
import { FREE_HOURS_REASON, type InvoiceCreditInput } from "./invoice-credits";
import { rateCents } from "./money";
import { readTypedDuration, TYPED_TOO_LONG } from "./typed-duration";

/** One credit or free-hours row as the form holds it: what was typed, before it is read. */
export type CreditRow = {
  id: string;
  kind: "credit" | "freeHours";
  unit: "amount" | "hours";
  value: string;
  reason: string;
  projectId: string;
  /** A credit kept on the client: its amount and reason are the stored ones, shown as text. */
  pendingCreditId?: string;
};

const MAX_REASON = 120;
const MAX_AMOUNT_CENTS = 100_000_000;
const AMOUNT_WORDS = "Enter an amount more than 0, like 20";
const HOURS_WORDS = "Enter the hours, like 1.5";

/** The project line a new credit is for: the one with the most minutes, the first of a tie; undefined with no lines. */
export function defaultCreditProjectId(lines: InvoiceLine[]): string | undefined {
  let best: InvoiceLine | undefined;
  for (const l of lines) if (!best || l.minutes > best.minutes) best = l;
  return best?.projectId;
}

/** The row's project when it is still a line on the invoice, else the default one (the client or period changed). */
export function creditProjectId(projectId: string, lines: InvoiceLine[]): string | undefined {
  return lines.some((l) => l.projectId === projectId) ? projectId : defaultCreditProjectId(lines);
}

function readAmount(value: string): { cents: number } | { error: string } {
  const cents = rateCents(value);
  if (cents === 0) return { error: AMOUNT_WORDS };
  return cents > MAX_AMOUNT_CENTS ? { error: "That amount is too large" } : { cents };
}

function readHours(value: string): { minutes: number } | { error: string } {
  const read = readTypedDuration(value);
  if (read.minutes !== undefined) return { minutes: read.minutes };
  if (read.error === TYPED_TOO_LONG) return { error: "One credit can be up to 24 hours" };
  return { error: read.error ?? HOURS_WORDS };
}

function readRow(row: CreditRow, projectId: string): { input: InvoiceCreditInput } | { error: string } {
  if (row.kind === "freeHours" || row.unit === "hours") {
    const hours = readHours(row.value);
    if ("error" in hours) return hours;
    if (row.kind === "freeHours") {
      return { input: { kind: "freeHours", projectId, reason: FREE_HOURS_REASON, minutes: hours.minutes } };
    }
    return readReason(row, { projectId, minutes: hours.minutes });
  }
  const amount = readAmount(row.value);
  if ("error" in amount) return amount;
  return readReason(row, { projectId, amountCents: amount.cents });
}

function readReason(
  row: CreditRow,
  amount: { projectId: string; minutes?: number; amountCents?: number },
): { input: InvoiceCreditInput } | { error: string } {
  const reason = row.reason.trim();
  if (!reason) return { error: "Say why the credit is given" };
  if (reason.length > MAX_REASON) return { error: `Keep the reason to ${MAX_REASON} characters` };
  return { input: { kind: "credit", reason, ...amount } };
}

/**
 * Reads the form's rows into the credits the server takes. A row that fails is left out of `inputs` and has its own
 * plain words in `errors`, by row id. A row for a project that is no longer on the invoice moves to the default one.
 */
export function readCreditRows(opts: { rows: CreditRow[]; lines: InvoiceLine[] }): {
  inputs: InvoiceCreditInput[];
  errors: Record<string, string>;
} {
  const inputs: InvoiceCreditInput[] = [];
  const errors: Record<string, string> = {};
  for (const row of opts.rows) {
    const projectId = creditProjectId(row.projectId, opts.lines);
    if (!projectId) continue;
    const read = readRow(row, projectId);
    if ("error" in read) errors[row.id] = read.error;
    else inputs.push(row.pendingCreditId ? { ...read.input, pendingCreditId: row.pendingCreditId } : read.input);
  }
  return { inputs, errors };
}
