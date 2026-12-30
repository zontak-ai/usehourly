"use client";

import { useEffect, useMemo, useState } from "react";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import { Eye } from "lucide-react";
import { toast } from "sonner";

import { ClientCurrency } from "@/components/currency-provider";
import { DocButton } from "@/components/doc-button";
import { EmptyState } from "@/components/empty-state";
import { PageShell } from "@/components/page-shell";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useUnbilled } from "@/components/use-unbilled";
import { toISODate } from "@/lib/dates";
import { feature } from "@/lib/features";
import { buildInvoice, type InvoiceSnapshot } from "@/lib/invoice";
import { downloadInvoicePdf } from "@/lib/invoice-pdf";
import { buildInvoiceRequest } from "@/lib/invoice-request";
import type { Rounding } from "@/lib/rounding";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

import { InvoiceCreditsCard } from "./invoice-credits-card";
import { InvoiceDetailsCard } from "./invoice-details-card";
import { AlreadyInvoiced, InvoiceNotices, MissingProfileNotice, NewInvoiceIntro } from "./invoice-form-notices";
import { InvoicePreviewCard, TaxChoice } from "./invoice-preview";
import { InvoiceReview } from "./invoice-review";
import { InvoiceSummary } from "./invoice-summary";
import { defaultClientId, defaultPeriodStart, periodFromParams } from "./new-invoice-start";
import { type RunningChoice, RunningTimerDialog } from "./running-timer-dialog";
import { useClientEntries } from "./use-client-entries";
import { useInvoiceCredits } from "./use-invoice-credits";

type InvoiceRequest = NonNullable<ReturnType<typeof buildInvoiceRequest>>;

/**
 * The invoice number in the form: the server's suggestion for `year` until the person types their own. The suggestion
 * is always this visit's own answer (issue 1419): a number from an earlier visit may be taken by now.
 */
function useSuggestedNumber(year: number) {
  const [number, setNumber] = useState("");
  const [numberTouched, setNumberTouched] = useState(false);
  // `abortOnUnmount` drops a question still open when the person leaves, so that the next visit cannot join it.
  const next = trpc.invoice.nextNumber.useQuery(
    { year },
    { enabled: year > 0, staleTime: 0, refetchOnMount: "always", trpc: { abortOnUnmount: true } },
  );
  useEffect(() => {
    if (!numberTouched && next.isFetchedAfterMount && !next.error && next.data) setNumber(next.data.number);
  }, [next.data, next.error, next.isFetchedAfterMount, numberTouched]);
  // The number field is `required`: a press before this visit's suggestion arrives is stopped by the browser's own form
  // check and is lost, although the total already shows (issue 1368). After a failed suggestion, or once the person has
  // cleared the number, the button stays on, so that a press opens the fields. A failure kept from an earlier visit
  // does not count.
  const isNumberPending = !numberTouched && !number && !(next.isFetchedAfterMount && next.error);
  function typeNumber(value: string) {
    setNumber(value);
    setNumberTouched(true);
  }
  return { number, typeNumber, isNumberPending };
}

export function NewInvoiceView() {
  const router = useRouter();
  const params = useSearchParams();
  const wantedClient = params.get("client");
  // A period asked for in the address (the "invoice due" prompt, issue 100): used as given when it is a real one.
  const [wantedRange] = useState(() => periodFromParams(params.get("from"), params.get("to")));
  const utils = trpc.useUtils();
  const me = trpc.account.me.useQuery();
  const clients = trpc.clients.list.useQuery();
  const create = trpc.invoice.create.useMutation();

  const [today, setToday] = useState<string | null>(null);
  const [clientId, setClientId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [netDays, setNetDays] = useState("30");
  const [notes, setNotes] = useState("");
  const [includeDetail, setIncludeDetail] = useState(true);
  const [compactNotes, setCompactNotes] = useState(false);
  const [includeInvoiced, setIncludeInvoiced] = useState(false);
  // The account's tax is added unless the person leaves it off this one invoice (a reverse-charge client, say).
  const [addTax, setAddTax] = useState(true);
  // The period follows the chosen client's unbilled time until the person sets the dates themselves.
  const [rangeTouched, setRangeTouched] = useState(wantedRange !== null);
  const unbilled = useUnbilled();

  useEffect(() => {
    const t = toISODate(new Date());
    setToday(t);
    setFrom(wantedRange?.from ?? `${t.slice(0, 7)}-01`);
    setTo(wantedRange?.to ?? t);
  }, [wantedRange]);

  const year = today ? Number(today.slice(0, 4)) : 0;
  const { number, typeNumber, isNumberPending } = useSuggestedNumber(year);

  const client = clients.data?.find((c) => c.id === clientId);
  const validRange = !!from && !!to && from <= to;

  // Open on the client with the most unbilled money (or the one asked for). Chosen once; the person's own choice is
  // never overwritten.
  useEffect(() => {
    if (clientId || !clients.data?.length || !unbilled.data) return;
    setClientId(defaultClientId(clients.data, unbilled.data, wantedClient));
  }, [clients.data, clientId, unbilled.data, wantedClient]);
  // The review step (2026-11-06): Preview invoice shows the invoice first; only Save and download PDF makes it. The
  // request it was made from is kept with it, also after Back to edit.
  const [review, setReview] = useState<{ request: InvoiceRequest; snapshot: InvoiceSnapshot } | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  // The period starts where `defaultPeriodStart` says (a reviewed one is kept) and ends today.
  const defaultFrom = defaultPeriodStart({ today, clientId, unbilled: unbilled.data, reviewed: review?.request });
  useEffect(() => {
    if (rangeTouched || !today) return;
    setFrom(defaultFrom);
    setTo(today);
  }, [defaultFrom, rangeTouched, today]);
  const { entries, entriesLoading } = useClientEntries({
    from,
    to,
    clientId,
    validRange,
    periodSettled: rangeTouched || (!unbilled.isPending && from === defaultFrom),
    unbilledPending: unbilled.isPending,
  });

  // Live preview uses the same math the server will snapshot.
  const rounding: Rounding = useMemo(
    () => ({
      step: client?.round_step ?? 0,
      mode: client?.round_mode === "nearest" ? "nearest" : "up",
      min: client?.round_min ?? 0,
    }),
    [client?.round_step, client?.round_mode, client?.round_min],
  );
  // Match by the project's client (not the active-project list) so archived projects count, exactly as the server does.
  // Days marked non-billable are never invoiced, and time already on an invoice is left out unless asked for (the
  // server does the same). Drafts stay in this list: `buildInvoice` leaves them off and reports what waits.
  const billableEntries = useMemo(
    () =>
      (entries.data ?? []).filter(
        (e) => e.project.client_id === clientId && !e.non_billable && (includeInvoiced || !e.invoice_id),
      ),
    [entries.data, clientId, includeInvoiced],
  );
  const totals = useMemo(() => buildInvoice(billableEntries, rounding), [billableEntries, rounding]);
  // The timer on THIS invoice's time (this client, this period, a billable project). It is billed only once stopped, so
  // Create invoice asks about it first (issue 431); a timer anywhere else does not touch this invoice. `buildInvoice`
  // counts no draft as running (stopping it would not bill it), and an account has at most one running timer.
  const runningEntry = totals.runningTimers > 0 ? (billableEntries.find((e) => e.started_at) ?? null) : null;
  const [runningChoice, setRunningChoice] = useState<RunningChoice | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const alreadyInvoiced = (entries.data ?? [])
    .filter((e) => e.project.client_id === clientId && e.invoice_id && e.project.billable && !e.non_billable)
    .reduce((a, e) => a + e.minutes, 0);
  const taxSetting =
    feature("invoiceTax") && me.data?.tax_rate ? { name: me.data.tax_name, rate: me.data.tax_rate } : null;
  const credits = useInvoiceCredits({ totals, tax: addTax ? taxSetting : null, client });
  const { inputs, money } = credits;
  // A $0.00 invoice is never what anyone means: block it and say why.
  const nothingToBill = totals.lines.length > 0 && totals.totalCents === 0;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (runningEntry) {
      setRunningChoice({ entry: runningEntry, onlyTime: totals.lines.length === 0 });
      return;
    }
    void openPreview();
  }

  /** The invoice as the form describes it: what the preview is asked for. Save sends the preview's own request. */
  function invoiceRequest() {
    const form = { from, to, number, netDays, notes, includeDetail, compactNotes, includeInvoiced };
    return buildInvoiceRequest({ client, today, form: { ...form, addTax: !!taxSetting && addTax }, credits: inputs });
  }

  /** Asks the server for the invoice Save would make (nothing is saved) and shows the review step; true once shown. */
  async function openPreview(): Promise<boolean> {
    const request = invoiceRequest();
    if (!request || previewing) return false;
    setPreviewing(true);
    try {
      // Straight from the server every time, never a cached answer: the time may have changed since.
      const { snapshot } = await utils.client.invoice.preview.query(request);
      setReview({ request, snapshot });
      setReviewOpen(true);
      setRunningChoice(null);
      return true;
    } catch (err) {
      toastError(err, "Couldn't show the invoice.");
      return false;
    } finally {
      setPreviewing(false);
    }
  }

  /**
   * Makes the invoice the review shows: it sends the request the review was made from, so figures reloaded since cannot
   * change the period, the credits or the number. The server prices it from what it holds now. Then downloads the PDF
   * and goes to the list; true once the invoice is made.
   */
  async function createInvoice(request: InvoiceRequest): Promise<boolean> {
    try {
      const { snapshot } = await create.mutateAsync(request);
      await Promise.all([
        utils.invoice.list.invalidate(),
        utils.invoice.listPage.invalidate(),
        utils.invoice.countByClient.invalidate(),
        utils.invoice.totals.invalidate(),
        utils.invoice.overdue.invalidate(),
        utils.entry.list.invalidate(),
      ]);
      try {
        await downloadInvoicePdf(snapshot);
      } catch (err) {
        // The invoice is saved either way; it can be downloaded again from the history page.
        toast.error(
          `Invoice saved, but the PDF couldn't be created: ${err instanceof Error ? err.message : "unknown error"}`,
        );
      }
      toast.success(`Invoice ${snapshot.number} saved.`);
      router.push("/dashboard/invoices");
      return true;
    } catch (err) {
      toastError(err, "Couldn't create the invoice.");
      return false;
    }
  }

  if (clients.isLoading || me.isLoading || !today) return <Skeleton className="mx-auto h-96 w-full max-w-5xl" />;

  // A tax number (VAT, GST) stands in for the US EIN when tax on invoices is on.
  const hasTaxId = !!me.data?.ein || (feature("invoiceTax") && !!me.data?.tax_number);
  const missingProfile = !hasTaxId || !me.data?.address;
  const hasClients = (clients.data ?? []).length > 0;

  const details = { clientId, number, from, to, netDays, notes, includeDetail, compactNotes };
  return (
    <form method="post" onSubmit={submit}>
      <PageShell nav="invoices" title="New invoice" description={<NewInvoiceIntro />}>
        {missingProfile && <MissingProfileNotice ein={hasTaxId ? "set" : null} address={me.data?.address} />}

        {!hasClients ? (
          <EmptyState>Add a client and project first, then log some time to invoice.</EmptyState>
        ) : (
          <>
            {review && reviewOpen && (
              <InvoiceReview
                snapshot={review.snapshot}
                saving={create.isPending}
                onSave={() => void createInvoice(review.request)}
                onBack={() => setReviewOpen(false)}
              />
            )}
            {/* Hidden, not removed, during the review: Back to edit finds every field (and "More options") as it was. */}
            <div hidden={reviewOpen} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
              <div className="flex flex-col gap-4">
                <InvoiceSummary clientName={client?.name} values={details} today={today}>
                  <InvoiceDetailsCard
                    clients={clients.data ?? []}
                    today={today}
                    values={details}
                    onClientId={setClientId}
                    onNumber={typeNumber}
                    onFrom={(v) => {
                      setFrom(v);
                      setRangeTouched(true);
                    }}
                    onTo={(v) => {
                      setTo(v);
                      setRangeTouched(true);
                    }}
                    onNetDays={setNetDays}
                    onNotes={setNotes}
                    onIncludeDetail={setIncludeDetail}
                    onCompactNotes={setCompactNotes}
                  />
                  <InvoiceCreditsCard credits={credits} lines={totals.lines} />
                </InvoiceSummary>
              </div>

              {/* The paper preview and the main action stay in view while the form scrolls. */}
              <div className="flex flex-col gap-4 lg:sticky lg:top-32">
                <ClientCurrency currency={client?.currency}>
                  <InvoicePreviewCard
                    validRange={validRange}
                    loading={entriesLoading}
                    error={entries.error?.message ?? null}
                    totals={totals}
                    clientName={client?.name}
                    money={money}
                    credits={credits.priced}
                  />
                  {taxSetting && <TaxChoice tax={taxSetting} add={addTax} onAdd={setAddTax} />}

                  <AlreadyInvoiced minutes={alreadyInvoiced} include={includeInvoiced} onInclude={setIncludeInvoiced} />
                  <InvoiceNotices
                    totals={totals}
                    rounding={rounding}
                    nothingToBill={nothingToBill}
                    leftover={{ cents: money.leftoverCents, clientName: client?.name }}
                  />
                </ClientCurrency>

                <div className="flex flex-wrap items-center gap-3">
                  <DocButton
                    type="submit"
                    tone="amber"
                    icon={<Eye />}
                    title={previewing ? "Opening…" : "Preview invoice"}
                    hint="nothing is saved yet"
                    label={previewing ? "Opening…" : "Preview invoice"}
                    busy={previewing}
                    busyLabel="Opening the preview"
                    // A running timer never leaves the button dead: pressed, it asks what to do with it (issue 431).
                    disabled={
                      previewing ||
                      create.isPending ||
                      !validRange ||
                      isNumberPending ||
                      nothingToBill ||
                      credits.blocked ||
                      (totals.lines.length === 0 && !runningEntry)
                    }
                  />
                  <Button type="button" variant="cancel" asChild>
                    <Link href="/dashboard/invoices">Cancel</Link>
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
        {/* Portalled out of the form, so its buttons never submit it. */}
        <RunningTimerDialog choice={runningChoice} onClose={() => setRunningChoice(null)} onContinue={openPreview} />
      </PageShell>
    </form>
  );
}
