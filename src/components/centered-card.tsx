import type { ReactNode } from "react";

import Link from "next/link";

import { LogoMark } from "@/components/logo";

/** A plain centered page for the emailed-link pages (reset password, verify email). */
export function CenteredCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bg-background text-foreground flex min-h-dvh flex-col items-center px-4 py-10">
      <Link href="/" className="mb-8 flex items-center gap-2 text-lg font-semibold">
        <LogoMark className="size-7" />
        UseHourly
      </Link>
      <main className="bg-card w-full max-w-sm space-y-6 rounded-2xl border p-6">
        <h1 className="text-center text-2xl font-medium">{title}</h1>
        {children}
      </main>
    </div>
  );
}
