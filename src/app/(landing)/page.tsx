import Link from "next/link";

import { ArrowRight, Bot, Code2, Heart, Keyboard, type LucideIcon, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";

import { ThemeSwitcher } from "@/app/(main)/dashboard/_components/header/theme-switcher";
import { ClaudeMark, CursorMark, OpenAIMark } from "@/components/assistant-logos";
import { AssistantTerminal } from "@/components/assistant-terminal";
import { InboxPicture } from "@/components/inbox-picture";
import { LandingDoors, LandingSteps, OUTLINE_BUTTON } from "@/components/landing-agent-first";
import { LandingShowcase } from "@/components/landing-showcase";
import { LogoMark } from "@/components/logo";
import { Reveal } from "@/components/reveal";
import { SignedInRedirect } from "@/components/signed-in-redirect";
import { Supporters } from "@/components/supporters";
import { TryDemoButton } from "@/components/try-demo-button";
import { APP_CONFIG } from "@/config/app-config";
import { DONATE_PLATFORM, donateUrl } from "@/lib/donate";
import { LANDING_JSON_LD } from "@/lib/landing-json-ld";

// `/` is a static file served before the Worker runs (scripts/landing-static.mjs): the build fails if anything here
// would make it render per request.
export const dynamic = "error";

export const metadata: Metadata = {
  title: "UseHourly: your agent keeps your timesheet. You say yes.",
  description:
    "A free, open source, agent-first timesheet. Claude, ChatGPT, Cursor or any MCP agent drafts your time, with proof when it has any. You approve it. Or type it yourself in seconds.",
  alternates: { canonical: "/" },
};

type Pledge = { Icon: LucideIcon; title: string; body: string; link?: { href: string; label: string } | null };

const PROMISES: Pledge[] = [
  {
    Icon: Heart,
    title: "Free, really",
    body: "No paywall, no ads. The owner pays for the servers; if it saves you time, you can chip in.",
    link: donateUrl() ? { href: donateUrl() ?? "#", label: `Support on ${DONATE_PLATFORM}` } : null,
  },
  {
    Icon: Code2,
    title: "Open source",
    body: "MIT licensed. Read every line, report a bug, or run your own copy.",
    link: { href: "https://github.com/zontak-ai/usehourly", label: "View the code" },
  },
  {
    Icon: ShieldCheck,
    title: "Private by design",
    body: "No ads and no trackers. An agent sees only your account, and you can turn it off at any time. Export everything, or delete it all.",
  },
  {
    Icon: Keyboard,
    title: "Still a timesheet",
    body: "Type 1.5, press Enter, done. Timer, month calendar, invoices and a tax summary. It works offline too.",
  },
];

export default function LandingPage() {
  return (
    <div className="landing text-foreground relative isolate min-h-dvh overflow-x-clip bg-[var(--landing-page)]">
      <SignedInRedirect />
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: our own constant JSON, not user input */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(LANDING_JSON_LD) }} />
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-6 py-5">
        <Link href="/" className="flex items-center gap-2 text-base font-semibold sm:text-lg">
          <LogoMark className="size-7 sm:size-8" aria-hidden />
          {APP_CONFIG.name}
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          <Link href="/help" className="hover:bg-muted rounded-lg px-4 py-2 text-sm font-medium max-sm:hidden">
            Help
          </Link>
          <Link
            href="/auth/v2/login"
            className="hover:bg-muted rounded-lg px-2.5 py-2 text-sm font-medium whitespace-nowrap sm:px-4"
          >
            Log in
          </Link>
          <Link
            href="/auth/v2/register"
            className="border-tint-edge bg-tint text-foreground hover:bg-tint-hover rounded-lg border px-3 py-2 text-sm font-medium whitespace-nowrap max-sm:hidden sm:px-4"
          >
            Create account
          </Link>
          {/* The light/dark switch sits top right, where people look for it, on a phone too (2026-11-08). */}
          <ThemeSwitcher />
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-6 pt-6 pb-16 md:pt-12 md:pb-24">
          <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
            <div className="flex flex-col items-start">
              <p className="bg-card inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium">
                <Bot className="size-4" aria-hidden />
                Free, open source, agent-first
              </p>
              {/* The headline (chosen by the owner 2026-12-16): the agent does the work, the person decides. The line
                  under it says how, and promises only what works today. */}
              <h1 className="mt-6 text-5xl leading-[1.02] font-extrabold tracking-tight text-balance md:text-6xl xl:text-7xl">
                Your agent keeps your timesheet. <span className="text-amber">You say yes.</span>
              </h1>
              <p className="text-muted-foreground mt-6 max-w-xl text-lg text-pretty md:text-xl">
                It drafts your time as it works, with proof of what it did when it has any. You check the drafts in your
                Inbox and approve. Only approved time goes on an invoice.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link
                  href="/auth/v2/register?next=%2Fdashboard%2Fagents"
                  className="bg-amber-fill inline-flex h-12 items-center justify-center rounded-xl px-6 text-base font-semibold whitespace-nowrap text-white transition-[filter] hover:brightness-110 max-sm:w-full dark:text-[var(--background)]"
                >
                  Connect your agent
                </Link>
                <TryDemoButton className={OUTLINE_BUTTON}>Try the demo, no sign-up</TryDemoButton>
              </div>
              <p className="text-muted-foreground mt-3 text-sm">
                No agent? It is still the fastest timesheet to type in.
              </p>
            </div>
            <InboxPicture />
          </div>
        </section>

        {/* Bands alternate (page colour, band colour) so each section has a clear start and end. */}
        <LandingSteps />
        <LandingDoors />

        <section aria-label="Your AI assistant" className="border-y bg-[var(--landing-band)]">
          <div className="mx-auto flex max-w-6xl flex-col items-center px-6 py-16 md:py-20">
            <div id="ai-assistants" className="w-full max-w-4xl scroll-mt-6">
              {/* The AI connection is a main reason to pick UseHourly, so it is said in words, not only shown. */}
              <div className="mx-auto mb-8 flex max-w-2xl flex-col items-center gap-3 text-center">
                <p className="text-muted-foreground font-mono text-xs tracking-[0.3em] uppercase">
                  Built-in MCP server
                </p>
                <h2 className="font-display text-3xl font-extrabold tracking-tight text-balance md:text-5xl">
                  Ask it in your own words.
                </h2>
                <p className="text-muted-foreground text-lg text-balance">
                  Connect Claude, ChatGPT or Cursor and say what you need: it drafts your time, finds the gaps, builds
                  timesheets and prepares invoices.
                </p>
                <ul className="mt-1 flex flex-wrap items-center justify-center gap-2" aria-label="Works with">
                  {[
                    { name: "Claude", Mark: ClaudeMark },
                    { name: "ChatGPT", Mark: OpenAIMark },
                    { name: "Cursor", Mark: CursorMark },
                    { name: "Claude Code", Mark: ClaudeMark },
                  ].map(({ name, Mark }) => (
                    <li
                      key={name}
                      className="bg-card inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium"
                    >
                      <Mark aria-hidden className="size-4" />
                      {name}
                    </li>
                  ))}
                  <li className="text-muted-foreground inline-flex items-center rounded-full border border-dashed px-3 py-1.5 text-sm font-medium">
                    + any MCP app
                  </li>
                </ul>
              </div>
              <AssistantTerminal />
              <div className="mt-6 text-center">
                <Link
                  href="/help?a=connect-assistant"
                  className="text-muted-foreground text-sm underline underline-offset-4"
                >
                  Connect yours in a minute: the steps for each assistant
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section id="see-it" className="mx-auto max-w-6xl px-6 py-16 md:py-20">
          <h2 className="font-display text-center text-3xl font-extrabold tracking-tight md:text-5xl">
            See it working.
          </h2>
          <p className="text-muted-foreground mx-auto mt-3 max-w-2xl text-center text-lg">
            Three real screens, with sample data: the day you log, the drafts you approve, and the invoice they become.
          </p>
          <div className="mt-8">
            <LandingShowcase />
          </div>
        </section>

        {/* The promises in one row (2026-10-24, the owner: "this page does not need to be long"). The feature grid that
            was here repeated the screens deck above, so it went; "Free. Open. Honest." and the small promises are one band. */}
        <section aria-labelledby="promises-heading" className="border-y bg-[var(--landing-band)]">
          <div className="mx-auto max-w-6xl px-6 py-16 md:py-20">
            <h2
              id="promises-heading"
              className="font-display text-center text-3xl font-extrabold tracking-tight md:text-5xl"
            >
              Free. Open. <span className="text-amber">Honest.</span>
            </h2>
            <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {PROMISES.map(({ Icon, title, body, link }) => (
                <li key={title} className="bg-card flex flex-col gap-2 rounded-2xl border p-5">
                  <span
                    aria-hidden
                    className="bg-foreground/[0.06] text-foreground grid size-10 place-items-center rounded-xl"
                  >
                    <Icon className="size-5" />
                  </span>
                  <h3 className="font-display mt-1 text-lg font-bold">{title}</h3>
                  <p className="text-muted-foreground text-sm">{body}</p>
                  {link && (
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-amber mt-auto inline-flex items-center gap-1 pt-1 text-sm font-semibold underline-offset-4 hover:underline"
                    >
                      {link.label} <ArrowRight className="size-4" aria-hidden />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
        <Supporters />

        <section aria-labelledby="start-heading" className="mx-auto max-w-6xl px-6 py-16 md:py-20">
          <Reveal className="bg-card text-foreground relative isolate overflow-hidden rounded-2xl border px-6 py-12 text-center md:py-16">
            <p className="font-mono text-xs tracking-[0.3em] uppercase opacity-70">Ready when you are</p>
            <h2 id="start-heading" className="font-display mt-3 text-4xl font-extrabold tracking-tight md:text-6xl">
              Start tracking today.
            </h2>
            <p className="text-muted-foreground mx-auto mt-4 max-w-md text-lg text-balance">
              It takes a minute to set up, and seconds a day after that.
            </p>
            <div className="mt-10 flex flex-col items-center gap-3">
              <Link
                href="/auth/v2/register"
                className="group/cta bg-amber-fill font-display dark:text-background relative inline-flex h-16 items-center gap-4 rounded-full py-2 pr-3 pl-8 text-xl font-bold text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)] transition-transform duration-300 hover:brightness-110 motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-[0.98]"
              >
                Create a free account
                <span className="dark:bg-background/25 dark:text-background grid size-12 place-items-center rounded-full bg-white/20 text-white transition-transform duration-300 group-hover/cta:translate-x-1 group-hover/cta:rotate-[-12deg]">
                  <ArrowRight className="size-6" aria-hidden />
                </span>
              </Link>
              <TryDemoButton className="border-foreground/20 bg-card/60 text-foreground hover:bg-card inline-flex items-center rounded-full border px-5 py-2 text-sm font-semibold transition-colors">
                or try the demo first, no sign-up
              </TryDemoButton>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-foreground/10 text-muted-foreground mx-auto flex max-w-6xl flex-col gap-3 border-t px-6 py-8 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <span>{APP_CONFIG.copyright} · Proudly created with AI</span>
        <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {donateUrl() && (
            <a
              href={donateUrl() ?? "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground inline-block py-2 whitespace-nowrap"
            >
              Support UseHourly
            </a>
          )}
          <a
            href="https://github.com/zontak-ai/usehourly/issues/new"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground inline-block py-2 whitespace-nowrap"
          >
            Report a bug
          </a>
          <Link href="/help" className="hover:text-foreground inline-block py-2 whitespace-nowrap">
            Help
          </Link>
          <Link href="/privacy" className="hover:text-foreground inline-block py-2 whitespace-nowrap">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-foreground inline-block py-2 whitespace-nowrap">
            Terms
          </Link>
          <Link href="/auth/v2/login" className="hover:text-foreground inline-block py-2 whitespace-nowrap">
            Log in
          </Link>
        </span>
      </footer>
    </div>
  );
}
