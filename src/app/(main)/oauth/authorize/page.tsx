import { Suspense } from "react";

import type { Metadata } from "next";

import { AuthorizeLoading, AuthorizeView } from "./authorize-view";

export const metadata: Metadata = { title: "Connect an app | UseHourly", robots: { index: false } };

/** The page owns the one card, so every state of the view sits in it. Sizes are in px: phones scale rem by 112.5%. */
export default function AuthorizePage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background p-[16px] text-foreground">
      <main className="w-full min-w-0 max-w-[520px] rounded-[20px] border bg-card p-[40px] text-card-foreground shadow-[var(--shadow-sheet)] max-md:px-[20px] max-md:py-[28px]">
        <Suspense fallback={<AuthorizeLoading />}>
          <AuthorizeView />
        </Suspense>
      </main>
    </div>
  );
}
