"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { safeNext } from "@/lib/safe-next";

/**
 * The link at the top right of a sign-in page: to the other form, or back to logging in. It keeps where the person
 * was going (`next`), when that is a path on this site.
 */
export function AuthSwitchLink() {
  const path = usePathname();
  const next = safeNext(useSearchParams().get("next"), "");
  const [lead, label, href] = path.startsWith("/auth/v2/register")
    ? ["Already have an account?", "Log in", "/auth/v2/login"]
    : path.startsWith("/auth/v2/login")
      ? ["New here?", "Create an account", "/auth/v2/register"]
      : [null, "Back to log in", "/auth/v2/login"];
  return (
    <span className="text-muted-foreground text-sm whitespace-nowrap">
      {/* On a phone only the link shows, so it never runs into the logo. */}
      {lead && <span className="max-sm:hidden">{lead} </span>}
      <Link
        prefetch={false}
        className="text-foreground inline-block py-2 font-medium"
        href={next ? `${href}?next=${encodeURIComponent(next)}` : href}
      >
        {label}
      </Link>
    </span>
  );
}
