"use client";

import Link from "next/link";

import { Button } from "@/components/ui/button";
import { LOGIN_PATH } from "@/lib/route-access";

export default function NotFound() {
  return (
    // Side padding so the sentence never runs to a phone's edges (walkthrough 2026-10-25); links styled as buttons,
    // not buttons inside links.
    <div className="flex h-dvh flex-col items-center justify-center space-y-2 px-4 text-center">
      <h1 className="text-2xl font-semibold">Page not found.</h1>
      <p className="text-muted-foreground max-w-md">The page you are looking for could not be found.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button asChild variant="outline">
          <Link prefetch={false} replace href="/">
            Home page
          </Link>
        </Button>
        <Button asChild variant="outline">
          <Link prefetch={false} replace href={LOGIN_PATH}>
            Log in
          </Link>
        </Button>
      </div>
    </div>
  );
}
