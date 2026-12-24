import { Suspense } from "react";

import type { Metadata } from "next";

import { AuthorizeLoading, AuthorizeView } from "./authorize-view";

export const metadata: Metadata = { title: "Connect an app | UseHourly", robots: { index: false } };

/** The page owns the one card, so every state of the view sits in it. Sizes are in px: phones scale rem by 112.5%. */
export default function AuthorizePage() {
  return (
    <div className="bg-background text-foreground flex min-h-dvh flex-col items-center justify-center p-[16px]">
      <main className="bg-card text-card-foreground w-full max-w-[520px] min-w-0 rounded-[20px] border p-[40px] shadow-[var(--shadow-sheet)] max-md:px-[20px] max-md:py-[28px]">
        <Suspense fallback={<AuthorizeLoading />}>
          <AuthorizeView />
        </Suspense>
      </main>
    </div>
  );
}
