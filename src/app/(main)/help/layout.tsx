import type { ReactNode } from "react";

import Link from "next/link";

import { cn } from "cn";
import { UserRound } from "lucide-react";

import { GlobalSearch } from "@/components/global-search";
import { LogoMark } from "@/components/logo";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { auth } from "@/lib/auth";
import { DASHBOARD_PATH } from "@/lib/route-access";

import { AppearanceControl } from "../dashboard/_components/header/appearance-control";
import { MobileNav } from "../dashboard/_components/header/mobile-nav";
import { SideNav } from "../dashboard/_components/header/side-nav";
import { ThemeSwitcher } from "../dashboard/_components/header/theme-switcher";
import { TopbarTimer } from "../dashboard/_components/header/topbar-timer";

/**
 * The frame for the Help page: public (linked from anywhere, readable with no account) and kept by the service worker
 * once opened, so it holds NOTHING personal. A signed-in person gets the app's own navigation (the tab bar, the optional
 * left menu, search, the light/dark switch, and a plain Account button in place of the named account menu) built without
 * a name or address. A visitor with no account is not shown the app's pages (they would
 * only lead to sign-in): they get a plain header with the logo, Log in, the light/dark switch and, from `sm` up, Create
 * account (on a phone it does not fit, as on the first page). A signed-in person also gets the clock of a running timer
 * (issue 1333): it asks for its data in the browser, so the page that the service worker keeps still holds nothing
 * personal.
 */
export default async function HelpLayout({ children }: { children: ReactNode }) {
  const signedIn = Boolean((await auth())?.user);
  return (
    <SidebarProvider style={{ "--sidebar-width": "calc(var(--spacing) * 68)" } as React.CSSProperties}>
      {signedIn && <SideNav />}
      <SidebarInset className={cn("min-w-0 overflow-x-clip", "[--dashboard-header-height:--spacing(12)]")}>
        <header className="bg-background/50 sticky top-0 z-50 flex h-12 shrink-0 items-center gap-2 backdrop-blur-md">
          <div className="flex w-full items-center justify-between px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-1">
              <Link
                href={signedIn ? DASHBOARD_PATH : "/"}
                className={cn(
                  "flex shrink-0 items-center gap-2 text-base font-semibold",
                  signedIn && "lg:[html[data-nav-position=left]_&]:hidden",
                )}
              >
                <LogoMark className="size-6 shrink-0" aria-hidden />
                <span className="max-sm:topbar-timer:sr-only">UseHourly</span>
              </Link>
              {signedIn && <TopbarTimer />}
            </div>
            <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              {signedIn ? (
                <>
                  <GlobalSearch />
                  <AppearanceControl />
                  <Link
                    href="/dashboard/account"
                    aria-label="Account"
                    title="Account"
                    className="bg-card hover:bg-muted focus-visible:ring-ring/50 grid size-10 place-items-center rounded-lg border outline-none focus-visible:ring-3"
                  >
                    <UserRound aria-hidden className="size-4" />
                  </Link>
                </>
              ) : (
                <>
                  <Link
                    href="/auth/v2/login"
                    className="hover:bg-muted rounded-lg px-2.5 py-2 text-sm font-medium whitespace-nowrap sm:px-3"
                  >
                    Log in
                  </Link>
                  <Link
                    href="/auth/v2/register"
                    className="border-tint-edge bg-tint text-foreground hover:bg-tint-hover rounded-lg border px-3 py-2 text-sm font-medium whitespace-nowrap max-sm:hidden"
                  >
                    Create account
                  </Link>
                </>
              )}
              {!signedIn && <ThemeSwitcher />}
            </div>
          </div>
        </header>
        {signedIn && <MobileNav />}
        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden p-2 max-sm:pb-[calc(6rem+env(safe-area-inset-bottom))] md:p-6">
          <main className="mx-auto w-full max-w-2xl min-w-0 px-2 pt-4 pb-12 sm:px-0 sm:pt-8">{children}</main>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
