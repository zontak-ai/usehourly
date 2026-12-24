import { Suspense } from "react";

import type { Metadata } from "next";

import { ANSWERS } from "@/content/help";
import { auth } from "@/lib/auth";

import { HelpCenter } from "./help-center";

export const metadata: Metadata = {
  title: "Help · UseHourly",
  description: "Short answers to common questions about UseHourly, and a search that finds the rest.",
};

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  // Next.js passes a repeated key as an array; the first value is the one HelpCenter's search box shows.
  const topic = [(await searchParams).q].flat()[0]?.trim();
  // Only a yes/no: the page is kept by the service worker, so it never holds a name or address (as in layout.tsx).
  const signedIn = Boolean((await auth())?.user);
  const answers = ANSWERS.map((a) => ({
    id: a.id,
    question: a.question,
    answer: a.answer,
    keywords: a.keywords,
    common: Boolean(a.common),
    oldSlugs: a.oldSlugs ?? [],
  }));
  return (
    <>
      <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">Help</h1>
      <p className="text-muted-foreground mt-2 mb-6">
        {topic ? `You came here looking for “${topic}”.` : "Short answers to common questions. Search finds the rest."}
      </p>
      {/* reading the address (?a=, ?q=) needs a Suspense boundary for the static part of the page */}
      <Suspense>
        <HelpCenter answers={answers} signedIn={signedIn} />
      </Suspense>
    </>
  );
}
