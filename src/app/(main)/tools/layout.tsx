import type { ReactNode } from "react";

import Link from "next/link";

import { LogoMark } from "@/components/logo";
import { PublicFooter } from "@/components/public-footer";

/** The frame of the free tools' pages and of their list. */
export default function ToolsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="bg-background text-foreground min-h-dvh">
      <header className="mx-auto flex w-full max-w-3xl items-center px-6 py-5">
        <Link href="/" className="flex items-center gap-2 text-lg font-semibold">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 px-6 pb-16">{children}</main>
      <PublicFooter width="max-w-3xl" />
    </div>
  );
}
