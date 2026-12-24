import Link from "next/link";

import type { Metadata } from "next";

import { LogoMark } from "@/components/logo";
import { addDays, formatDate, isRealDate } from "@/lib/dates";

export const metadata: Metadata = {
  title: "Account deleted · UseHourly",
  robots: { index: false },
};

/** How long our hosting provider keeps its disaster-recovery copies, as the text below says. */
const RECOVERY_DAYS = 30;

/** The day the last recovery copy of an account deleted on `deletedOn` (YYYY-MM-DD) has expired. */
function lastCopyGone(deletedOn: string): string {
  return formatDate(addDays(deletedOn, RECOVERY_DAYS), "full");
}

/**
 * Where deleting an account lands (issue 219): it used to drop people on the home page with no word.
 * `?on=YYYY-MM-DD`, the day of the deletion, adds the date by which the recovery copies are gone.
 * An `on` that is malformed, empty or repeated is ignored: the page shows without that date (issue 1129).
 */
export default async function AccountDeletedPage({
  searchParams,
}: {
  searchParams: Promise<{ on?: string | string[] }>;
}) {
  const { on } = await searchParams;
  const goneBy = typeof on === "string" && isRealDate(on) ? lastCopyGone(on) : null;
  return (
    <main className="bg-background flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="bg-card ring-foreground/10 flex w-full max-w-md flex-col gap-4 rounded-3xl p-6 shadow-[var(--shadow-sheet)] ring-1">
        <LogoMark className="size-8" aria-hidden />
        <h1 className="text-2xl font-semibold tracking-tight">Your account is deleted</h1>
        <p className="text-foreground/80">
          Your clients, projects, time entries, invoices and settings were removed. Copies kept by our hosting provider
          for disaster recovery expire on their own within 30 days.
        </p>
        {goneBy && <p className="text-foreground/80">{`The last of those copies will be gone by ${goneBy}.`}</p>}
        <p className="text-foreground/80">Thank you for using UseHourly.</p>
        <div className="flex flex-wrap gap-3 pt-2">
          <Link href="/" className="font-medium underline underline-offset-4">
            Back to the home page
          </Link>
          <Link href="/auth/v2/register" className="font-medium underline underline-offset-4">
            Start a new account
          </Link>
        </div>
      </div>
    </main>
  );
}
