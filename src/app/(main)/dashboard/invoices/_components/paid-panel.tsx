"use client";

import { useState } from "react";

import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/dates";

/**
 * Mark an invoice paid on a date (defaults to today), change that date, or mark it unpaid. Opens inside the invoice's
 * own card (not in a popup); the card owns whether it is open. A date before the invoice's date is pointed out under
 * the box and can still be saved.
 */
export function PaidPanel({
  invoice,
  today,
  onSave,
  onClose,
  busy,
}: {
  invoice: { number: string; issue_date: string; paid_date: string | null };
  today: string;
  /** False when the change was refused or failed (the caller has already said why). */
  onSave: (date: string | null) => Promise<boolean>;
  onClose: () => void;
  busy: boolean;
}) {
  const [date, setDate] = useState(invoice.paid_date ?? today);
  // Both are YYYY-MM-DD, so text order is date order.
  const isBeforeIssueDate = date !== "" && date < invoice.issue_date;

  async function save(next: string | null) {
    // A refused date stays in the box, to be corrected.
    if (await onSave(next)) onClose();
  }

  return (
    <section
      aria-label={`${invoice.paid_date ? "Payment received" : "Mark as paid"} ${invoice.number}`}
      className="bg-band-3 flex flex-col gap-3 border-t px-4 py-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{invoice.paid_date ? "Payment received" : "Mark as paid"}</h3>
          <p className="text-foreground/75 text-sm">When did the money arrive? It counts toward that year's income.</p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-10 shrink-0"
          onClick={onClose}
          aria-label="Close"
        >
          <X />
        </Button>
      </div>
      <div className="grid max-w-xs gap-1.5">
        <Label htmlFor={`paid-date-${invoice.number}`}>Date the money arrived</Label>
        <div>
          <Input
            id={`paid-date-${invoice.number}`}
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          {/* Always in the page: a screen reader announces reliably only into a region that was there before. */}
          <div role="status">
            {isBeforeIssueDate && (
              <p className="text-foreground/75 mt-1.5 text-sm">
                {`This is before the invoice's date, ${formatDate(invoice.issue_date, "full")}. It will count toward ${date.slice(0, 4)}.`}
              </p>
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy || !date} onClick={() => save(date)}>
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button type="button" variant="cancel" onClick={onClose}>
          Cancel
        </Button>
        {invoice.paid_date && (
          <Button variant="ghost" disabled={busy} onClick={() => save(null)}>
            Mark unpaid
          </Button>
        )}
      </div>
    </section>
  );
}
