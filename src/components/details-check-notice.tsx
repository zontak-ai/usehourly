"use client";

import type { MouseEvent } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { pushLocationHash } from "@/components/use-location-hash";
import { isPlainClick } from "@/lib/route-progress";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

/**
 * Asks the owner once, after a claim of a never-confirmed account that kept its data, to check what prints on invoices
 * (issue 1302). Opening or dismissing it is remembered on the account.
 */
export function DetailsCheckNotice({ isDue }: { isDue: boolean }) {
  const router = useRouter();
  const close = trpc.account.closeDetailsCheck.useMutation({
    // The layout is read again, so that Back does not restore an old one with the question.
    onSuccess: () => router.refresh(),
    onError: (err) => toastError(err, "Couldn't save that."),
  });
  // Gone at once on the press; back when the save fails.
  if (!isDue || close.isPending || close.isSuccess) return null;

  function openInvoiceDetails(e: MouseEvent<HTMLAnchorElement>) {
    close.mutate();
    // On the Account page only the #part changes. The link would not tell Next's router, and the refresh after the save
    // would write the old address back.
    if (window.location.pathname === "/dashboard/account" && isPlainClick(e)) {
      e.preventDefault();
      pushLocationHash("invoices");
    }
  }

  return (
    <Notice
      role="note"
      aria-label="Check your invoice details"
      className="mx-auto mb-3 flex w-full max-w-5xl flex-col gap-3 sm:flex-row sm:items-center print:hidden"
    >
      <p className="flex-1">
        You had not confirmed your email before. Please check these details. Check that the name, business details and
        payment instructions are yours: they print on your invoices.
      </p>
      <div className="flex gap-2">
        <Button asChild variant="outline" className="h-11 sm:h-10">
          <Link href="/dashboard/account#invoices" onClick={openInvoiceDetails}>
            Check details
          </Link>
        </Button>
        <Button type="button" variant="ghost" className="h-11 sm:h-10" onClick={() => close.mutate()}>
          Dismiss
        </Button>
      </div>
    </Notice>
  );
}
