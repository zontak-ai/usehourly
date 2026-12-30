"use client";

import { Trash2 } from "lucide-react";
import { toast } from "sonner";

import { InlineConfirm } from "@/components/inline-confirm";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

export function DeleteInvoiceConfirm({
  invoice,
  onClose,
  onDeleted = onClose,
}: {
  invoice: { id: string; number: string } | null;
  onClose: () => void;
  /** After the invoice is gone (the page leaves its address); closing by default. */
  onDeleted?: () => void;
}) {
  const utils = trpc.useUtils();
  const del = trpc.invoice.delete.useMutation();

  async function remove(id: string, number: string) {
    try {
      await del.mutateAsync({ id });
      await Promise.all([
        utils.invoice.list.invalidate(),
        utils.invoice.listPage.invalidate(),
        utils.invoice.countByClient.invalidate(),
        utils.invoice.latest.invalidate(),
        utils.invoice.totals.invalidate(),
        utils.invoice.overdue.invalidate(),
        utils.entry.list.invalidate(),
      ]);
      toast.success(`Invoice ${number} deleted.`);
      onDeleted();
    } catch (err) {
      toastError(err, "Couldn't delete that invoice.");
    }
  }

  if (!invoice) return null;
  return (
    <InlineConfirm
      title={`Delete invoice ${invoice.number}?`}
      confirmLabel="Delete invoice"
      confirmIcon={<Trash2 />}
      pending={del.isPending}
      onConfirm={() => void remove(invoice.id, invoice.number)}
      onCancel={onClose}
    >
      This can't be undone. The invoice and any private links to it are removed. Your time entries are not touched.
    </InlineConfirm>
  );
}
