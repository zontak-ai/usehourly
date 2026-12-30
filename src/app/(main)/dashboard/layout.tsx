import type { ReactNode } from "react";

import Link from "next/link";
import { redirect } from "next/navigation";

import { cn } from "cn";

import { CurrencyProvider } from "@/components/currency-provider";
import { DemoBanner } from "@/components/demo-banner";
import { DetailsCheckNotice } from "@/components/details-check-notice";
import { GlobalSearch } from "@/components/global-search";
import { GoogleCalendarProvider } from "@/components/google-calendar-config";
import { TimerBadge } from "@/components/install-app";
import { LocalFirst } from "@/components/local-first";
import { LogoMark } from "@/components/logo";
import { OfflineGuard } from "@/components/offline-guard";
import { OfflineSync } from "@/components/offline-sync";
import { RouteProgress } from "@/components/route-progress";
import { SupportNotice } from "@/components/support-notice";
import { SwipeNav } from "@/components/swipe-nav";
import { ThemeSync } from "@/components/theme-sync";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { UsageBeacon } from "@/components/usage-beacon";
import { WarmPages } from "@/components/warm-pages";
import { isAdminUser } from "@/lib/admin";
import { auth } from "@/lib/auth";
import { donateUrl } from "@/lib/donate";
import { feature } from "@/lib/features";
import { googleCalendarClientIdFor } from "@/lib/google-calendar-config";
import { getPrisma } from "@/lib/prisma";
import { sessionStillValid } from "@/lib/session-version";
import { readSavedTheme } from "@/lib/theme-sync";
import { HOME_TOKENS, homePathFor } from "@/server/home-path";
import { readSupportNotice } from "@/server/support-notice";

import { AppearanceControl } from "./_components/header/appearance-control";
import { MobileNav } from "./_components/header/mobile-nav";
import { SideNav } from "./_components/header/side-nav";
import { TopbarTimer } from "./_components/header/topbar-timer";
import { UserMenu } from "./_components/header/user-menu";

export default async function Layout({ children }: Readonly<{ children: ReactNode }>) {
  const session = await auth();
  // The proxy already sends signed-out visitors away; this is the second lock on the same door.
  if (!session?.user?.id) redirect("/auth/v2/login");
  // Read the name from the DB, not the JWT, so profile edits show up immediately.
  const prisma = await getPrisma();
  // The owner's "chip in" note is read in the same round trip as the person, so it adds no waiting.
  const [dbUser, supportNotice] = await Promise.all([
    prisma.authUser.findUnique({
      where: { id: session.user.id },
      select: {
        name: true,
        email: true,
        token_version: true,
        theme_mode: true,
        email_verified_at: true,
        details_check_due: true,
        is_demo: true,
        currency: true,
        avatar: true,
        api_tokens: HOME_TOKENS,
      },
    }),
    readSupportNotice(prisma),
  ]);
  // Signed in with an old token (password changed, signed out everywhere, or the account is gone):
  // clear the cookie through a route handler, then land on the login page.
  if (!dbUser || !sessionStillValid(session.user.tv, dbUser.token_version)) {
    redirect("/api/session-expired");
  }
  const home = homePathFor(dbUser);
  const isAdmin = isAdminUser(dbUser);
  // With pictures hidden (lib/features.ts) everyone shows their initials, even someone who uploaded a picture before.
  const user = {
    name: dbUser?.name ?? "You",
    email: dbUser?.email ?? "",
    avatar: feature("avatar") ? (dbUser?.avatar ?? null) : null,
  };
  // The calendar hook reads null (no Google button) when the provider is not mounted, so it is left out with the feature.
  const withCalendar = (children: ReactNode) =>
    feature("calendar") ? (
      <GoogleCalendarProvider clientId={googleCalendarClientIdFor({ isAdmin, isDemo: Boolean(dbUser?.is_demo) })}>
        {children}
      </GoogleCalendarProvider>
    ) : (
      children
    );
  const savedTheme = readSavedTheme(dbUser ?? {});
  return (
    <OfflineGuard userId={session.user.id}>
      <LocalFirst userId={session.user.id} isDemo={Boolean(dbUser?.is_demo)} />
      {withCalendar(
        <CurrencyProvider currency={dbUser?.currency ?? "USD"}>
          <SidebarProvider
            style={
              {
                "--sidebar-width": "calc(var(--spacing) * 68)",
              } as React.CSSProperties
            }
          >
            <SideNav isAdmin={isAdmin} home={home} />
            <SidebarInset
              className={cn(
                "[html[data-content-layout=centered]_&>*]:mx-auto",
                "[html[data-content-layout=centered]_&>*]:w-full",
                "[html[data-content-layout=centered]_&>*]:max-w-screen-2xl",
                "peer-data-[variant=inset]:border",
                "[--dashboard-header-height:--spacing(12)]",
                "min-w-0 overflow-x-clip",
              )}
            >
              <UsageBeacon />
              <RouteProgress />
              <WarmPages />
              <TimerBadge />
              {feature("swipe") && <SwipeNav />}
              <ThemeSync saved={savedTheme} enabled={session?.user?.demo !== true} />
              {session?.user?.demo === true && <DemoBanner />}
              {/* No backdrop-filter on a phone: it would make the fixed bottom tab bar (inside this header) position itself against the header instead of the screen. */}
              {/* Stuck to the top on a phone (a slim bar) and on a wide screen (one row); in between, the menu pills take a second row, so it scrolls away instead of covering the page. */}
              <header className="max-sm:bg-background sm:bg-background/85 top-0 z-40 shrink-0 border-b max-sm:sticky sm:backdrop-blur-md lg:sticky print:hidden">
                {/* While the clock of a running timer is shown, a phone keeps one row: the word beside the logo gives way. */}
                <div className="max-sm:topbar-timer:flex-nowrap max-sm:topbar-timer:gap-x-2 flex w-full flex-wrap items-center justify-between gap-x-3 px-4 py-2 lg:px-6">
                  <div className="flex min-w-0 items-center gap-1 lg:flex-1 lg:gap-2">
                    <Link
                      href={home}
                      className="font-display flex shrink-0 items-center gap-2 text-lg font-extrabold whitespace-nowrap lg:[html[data-nav-position=left]_&]:hidden"
                    >
                      <LogoMark className="size-6 shrink-0" aria-hidden />
                      {/* From 1024 to 1280px the six tabs need the room: the clock alone shows there (the word was cut to "Usel"). */}
                      <span className="max-sm:topbar-timer:sr-only lg:max-xl:sr-only">UseHourly</span>
                    </Link>
                    <TopbarTimer />
                  </div>
                  <MobileNav />
                  <div className="flex shrink-0 items-center justify-end gap-2 lg:flex-1">
                    <GlobalSearch demo={Boolean(dbUser?.is_demo)} />
                    <AppearanceControl />
                    <UserMenu user={user} isAdmin={isAdmin} />
                  </div>
                </div>
              </header>
              {/* Pages can set data-content-padding="false" to render full-bleed app layouts. */}
              <div className="min-h-0 min-w-0 flex-1 overflow-x-clip p-2 has-data-[content-padding=false]:p-0 max-sm:pb-[calc(6rem+env(safe-area-inset-bottom))] md:p-6 md:has-data-[content-padding=false]:p-0">
                <OfflineSync />
                <SupportNotice cost={dbUser?.is_demo ? null : (supportNotice?.cost ?? null)} url={donateUrl()} />
                <DetailsCheckNotice isDue={Boolean(dbUser?.details_check_due)} />
                {children}
              </div>
            </SidebarInset>
          </SidebarProvider>
        </CurrencyProvider>,
      )}
    </OfflineGuard>
  );
}
