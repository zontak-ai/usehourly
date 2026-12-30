import Link from "next/link";

import type { Metadata } from "next";

import { FREE_TOOLS } from "@/lib/free-tools";

export const metadata: Metadata = {
  title: "Free tools for hours and time zones | UseHourly",
  description: "Hours calculator, time between two times, minutes to decimal hours and time zones. Free, no account.",
  alternates: { canonical: "/tools" },
};

export default function FreeToolsPage() {
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Free tools</h1>
      <p className="text-muted-foreground">They need no account, and nothing you type is sent anywhere.</p>
      <ul className="space-y-4">
        {FREE_TOOLS.map((tool) => (
          <li key={tool.href}>
            <Link
              href={tool.href}
              className="inline-flex items-center font-medium underline underline-offset-4 max-md:min-h-11"
            >
              {tool.name}
            </Link>
            <p className="text-muted-foreground text-sm">{tool.summary}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
