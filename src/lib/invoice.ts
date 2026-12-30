import type { InvoiceCredit } from "./invoice-credits";
import { formatMoney } from "./money";
import { billedMinutes, NO_ROUNDING, type Rounding } from "./rounding";
import type { InvoiceTax } from "./tax";

/** Pure invoice math, shared by the server (which snapshots) and the builder page (live preview). */

export type InvoiceEntry = {
  date: string;
  minutes: number;
  note: string;
  started_at: Date | string | null;
  project_id: string;
  project: { name: string; hourly_rate: number; billable: boolean; client_id?: string };
  /** "draft" is an assistant's time that waits for the person's approval; absent means confirmed. */
  state?: string;
};

export type InvoiceLine = {
  projectId: string;
  project: string;
  minutes: number;
  rateCents: number;
  amountCents: number;
};

export type InvoiceDetailRow = { date: string; project: string; note: string; minutes: number };

export type InvoiceTotals = {
  lines: InvoiceLine[];
  detail: InvoiceDetailRow[];
  totalMinutes: number;
  /** Minutes actually logged; differs from totalMinutes only when a rounding rule applies. */
  loggedMinutes: number;
  totalCents: number;
  /** Billable projects included at a $0 rate — almost certainly a missing rate. The id lets the screen set it there. */
  zeroRateProjects: { id: string; name: string }[];
  /** Minutes on non-billable projects, left off the invoice. */
  skippedMinutes: number;
  runningTimers: number;
  /** Stored minutes of drafts on billable projects, left off until the person approves them. */
  waitingMinutes: number;
  /** Drafts on billable projects whose timer still runs; their minutes are not stored until it is stopped. */
  waitingTimers: number;
};

/** Amount for `minutes` at `rateCents`/hour, rounded once per line to the nearest cent. */
export function amountCents(minutes: number, rateCents: number): number {
  return Math.round((minutes * rateCents) / 60);
}

/**
 * Whether an invoice bills this entry: approved time only (no draft), a billable project, minutes logged and no running
 * timer. The one rule behind the invoice lines, the entries `invoice.create` marks as billed and the MCP unbilled-time
 * preview.
 */
export function isBilledEntry(e: Pick<InvoiceEntry, "minutes" | "started_at" | "project" | "state">): boolean {
  return e.state !== "draft" && e.project.billable && e.minutes > 0 && !e.started_at;
}

export function buildInvoice(entries: InvoiceEntry[], rounding: Rounding = NO_ROUNDING): InvoiceTotals {
  const byProject = new Map<string, InvoiceLine>();
  const detail: InvoiceDetailRow[] = [];
  let skippedMinutes = 0;
  let runningTimers = 0;
  let loggedMinutes = 0;
  let waitingMinutes = 0;
  let waitingTimers = 0;

  for (const e of entries) {
    // A draft is only reported as waiting, and only where approving it would add to the invoice.
    if (e.state === "draft") {
      if (e.project.billable) {
        waitingMinutes += e.minutes;
        if (e.started_at) waitingTimers += 1;
      }
      continue;
    }
    if (!e.project.billable) {
      skippedMinutes += e.minutes;
      continue;
    }
    // A running timer is billed only once stopped (the server reads `started_at: null`), so the preview leaves it off too,
    // even when it already holds minutes from before a resume (issue 431).
    if (e.started_at) {
      runningTimers += 1;
      continue;
    }
    if (!isBilledEntry(e)) continue; // only an empty entry is left here
    const line = byProject.get(e.project_id) ?? {
      projectId: e.project_id,
      project: e.project.name,
      minutes: 0,
      rateCents: e.project.hourly_rate,
      amountCents: 0,
    };
    const billed = billedMinutes(e.minutes, rounding);
    loggedMinutes += e.minutes;
    line.minutes += billed;
    byProject.set(e.project_id, line);
    detail.push({ date: e.date, project: e.project.name, note: e.note, minutes: billed });
  }

  const lines = [...byProject.values()]
    .map((l) => ({ ...l, amountCents: amountCents(l.minutes, l.rateCents) }))
    .sort((a, b) => a.project.localeCompare(b.project));
  detail.sort((a, b) => a.date.localeCompare(b.date) || a.project.localeCompare(b.project));

  return {
    lines,
    detail,
    totalMinutes: lines.reduce((a, l) => a + l.minutes, 0),
    loggedMinutes,
    totalCents: lines.reduce((a, l) => a + l.amountCents, 0),
    zeroRateProjects: lines.filter((l) => l.rateCents === 0).map((l) => ({ id: l.projectId, name: l.project })),
    skippedMinutes,
    runningTimers,
    waitingMinutes,
    waitingTimers,
  };
}

export type InvoiceSnapshot = {
  /** ISO currency the amounts are in, frozen when the invoice is made; absent on older invoices (US dollars). */
  currency?: string;
  seller: {
    name: string;
    ein: string | null;
    address: string | null;
    email: string;
    logo: string | null;
    // absent on invoices issued before it existed.
    paymentInstructions?: string | null;
    /** sha-256 of the logo stored in invoice_logos (new invoices keep `logo` null and point here). */
    logoHash?: string | null;
    /** The seller's tax registration ("VAT number", "GB123456789"); absent or null = none printed. */
    taxNumber?: { label: string; value: string } | null;
  };
  // address/logo are absent on invoices issued before they existed.
  client: {
    name: string;
    legalName?: string | null;
    address?: string | null;
    logo?: string | null;
    logoHash?: string | null;
  };
  number: string;
  issueDate: string;
  dueDate: string | null;
  periodFrom: string;
  periodTo: string;
  notes: string;
  includeDetail: boolean;
  /** Line items show only the first line of each description (full text stays in the time detail). */
  compactNotes?: boolean;
  /** The client's rounding rule when the invoice was issued; absent = exact minutes. Minutes above are already rounded. */
  rounding?: Rounding;
  /** Minutes actually logged, kept when a rounding rule changed the billed total. */
  loggedMinutes?: number;
  lines: InvoiceLine[];
  detail: InvoiceDetailRow[];
  totalMinutes: number;
  /** What the client pays: the lines' sum less any `credits`, plus `tax` when one was added. */
  totalCents: number;
  /** The lines' sum after credits, before tax; present only when a tax or a credit was added (older invoices have none). */
  subtotalCents?: number;
  /** Credits and free hours taken off before tax, priced when the invoice was made; absent = none. */
  credits?: InvoiceCredit[];
  /** The tax added on the subtotal (issue #71 step 4); absent = none. */
  tax?: InvoiceTax;
  /** The client's usual hourly rate when the invoice was made, in the invoice currency; absent = none set (older invoices have none). */
  listRateCents?: number;
};

// Money formatting lives in lib/money.ts (one currency per account); re-exported so invoice code reads as before.
export { formatMoney };

/** Lowercase blob the history search matches against. */
export function buildSearchText(s: InvoiceSnapshot): string {
  return [
    s.number,
    s.client.name,
    s.client.legalName ?? "",
    s.notes,
    ...s.lines.map((l) => l.project),
    ...s.detail.map((d) => d.note),
    ...(s.credits ?? []).map((c) => c.reason),
    s.issueDate,
    formatMoney(s.totalCents, s.currency),
  ]
    .join(" \n ")
    .toLowerCase();
}
