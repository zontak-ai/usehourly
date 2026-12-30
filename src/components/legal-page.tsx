import type { ReactNode } from "react";

import Link from "next/link";

import { LogoMark } from "@/components/logo";
import { PublicFooter } from "@/components/public-footer";

/** Plain page frame for the privacy and terms pages. `width` is the widest the text column may be. */
export function LegalPage({
  title,
  updated,
  width = "max-w-3xl",
  children,
}: {
  title: string;
  updated: string;
  width?: string;
  children: ReactNode;
}) {
  return (
    <div className="bg-background text-foreground min-h-dvh">
      <header className={`mx-auto flex w-full ${width} items-center px-6 py-5`}>
        <Link href="/" className="flex items-center gap-2 text-lg font-semibold">
          <LogoMark className="size-7" />
          UseHourly
        </Link>
      </header>
      <main className={`mx-auto ${width} px-6 pb-16`}>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground mt-2 text-sm">Last updated {updated}</p>
        <div className="mt-6 space-y-5 text-base leading-relaxed [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6">
          {children}
        </div>
      </main>
      <PublicFooter width={width} />
    </div>
  );
}
