"use client";

import { useState } from "react";

import { toast } from "sonner";

import { useMoney } from "@/components/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { MAX_PENDING_CREDITS } from "@/lib/invoice-credits";
import { rateCents } from "@/lib/money";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

const MAX_AMOUNT_CENTS = 100_000_000;
const MAX_REASON = 120;

/** One pending credit: the amount in the client's currency, why it was given, and Remove. */
function PendingRow({ credit, onRemove }: { credit: { amountCents: number; reason: string }; onRemove: () => void }) {
  const money = useMoney();
  return (
    <li className="flex flex-wrap items-center gap-2 rounded-lg border p-3" data-testid="pending-credit">
      <span className="font-medium font-mono text-sm">{money(credit.amountCents)}</span>
      <span className="min-w-0 flex-1 text-sm">{credit.reason}</span>
      <Button type="button" variant="outline" className="min-h-9" onClick={onRemove}>
        Remove
      </Button>
    </li>
  );
}

/**
 * "Credit for the next invoice" under the Billing details form: the credits kept on this client (each is taken off its
 * next invoice) and a row to keep one more. It is not part of the details form, so it is not a form: Save credit is a
 * plain button and Enter in a box saves the credit.
 */
export function ClientCreditsCard({ clientId }: { clientId: string }) {
  const utils = trpc.useUtils();
  const credits = trpc.clients.pendingCredits.useQuery({ clientId });
  const add = trpc.clients.addCredit.useMutation();
  const remove = trpc.clients.removeCredit.useMutation();
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => utils.clients.pendingCredits.invalidate({ clientId });

  async function save() {
    const cents = rateCents(amount);
    if (cents === 0 || cents > MAX_AMOUNT_CENTS) return setError("Enter an amount more than 0, like 20");
    if (!reason.trim()) return setError("Say why the credit is given");
    setError(null);
    try {
      await add.mutateAsync({ clientId, amountCents: cents, reason: reason.trim() });
      setAmount("");
      setReason("");
      await refresh();
    } catch (err) {
      toastError(err, "Couldn't save that credit.");
    }
  }

  async function drop(id: string) {
    try {
      await remove.mutateAsync({ id });
      await refresh();
      toast.success("Credit removed.");
    } catch (err) {
      toastError(err, "Couldn't remove that credit.");
      await refresh();
    }
  }

  function onEnter(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    void save();
  }

  const list = credits.data ?? [];
  return (
    <section aria-label="Credit for the next invoice" className="mt-4 grid gap-3 rounded-lg border bg-card p-4">
      <h3 className="font-semibold text-base">Credit for the next invoice</h3>
      {credits.isLoading && <Skeleton className="h-10 w-full" />}
      {credits.data && list.length === 0 && (
        <p className="text-foreground/70 text-sm">
          No credit waiting. A credit you save here is taken off this client&apos;s next invoice.
        </p>
      )}
      {list.length > 0 && (
        <ul className="grid gap-2">
          {list.map((c) => (
            <PendingRow key={c.id} credit={c} onRemove={() => void drop(c.id)} />
          ))}
        </ul>
      )}
      {list.length < MAX_PENDING_CREDITS && (
        <div className="flex flex-wrap items-end gap-2 max-sm:flex-col max-sm:items-stretch">
          <div className="grid gap-1.5">
            <Label htmlFor={`credit-amount-${clientId}`}>Amount</Label>
            <Input
              id={`credit-amount-${clientId}`}
              type="text"
              inputMode="decimal"
              value={amount}
              placeholder="20"
              aria-invalid={!!error}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={onEnter}
              className="min-h-9 w-28 font-mono max-sm:w-full"
            />
          </div>
          <div className="grid min-w-40 flex-1 gap-1.5">
            <Label htmlFor={`credit-reason-${clientId}`}>Reason</Label>
            <Input
              id={`credit-reason-${clientId}`}
              type="text"
              value={reason}
              placeholder="late delivery"
              maxLength={MAX_REASON}
              aria-invalid={!!error}
              onChange={(e) => setReason(e.target.value)}
              onKeyDown={onEnter}
              className="min-h-9"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-9"
            disabled={add.isPending}
            onClick={() => void save()}
          >
            Save credit
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
