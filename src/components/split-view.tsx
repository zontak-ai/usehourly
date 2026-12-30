"use client";

import type { MouseEvent, ReactNode } from "react";

import Link from "next/link";

import { ArrowUpRight, ChevronLeft, type LucideIcon } from "lucide-react";

import { pushLocationHash } from "@/components/use-location-hash";
import { ROW_FIGURE } from "@/lib/figures";
import { isPlainClick } from "@/lib/route-progress";

/**
 * A list beside the chosen item, in ONE card (Clients, issue 238; Account, issue 283). From 768px the list sits on the
 * left and the item on the right; on a phone they are two screens: `view` says which one shows, and the item's screen
 * starts with a "‹ back" link to the list.
 */
export function SplitView({
  view,
  list,
  back,
  headerless,
  detailClassName = "",
  wideList = false,
  children,
}: {
  view: "list" | "detail";
  list: ReactNode;
  /** The phone's way back from the item to the list. */
  back: { href: string; label: string; onBack: () => void };
  /** Why the card has no header band of its own (the page check asks for a reason). */
  headerless: string;
  detailClassName?: string;
  /**
   * A 20rem list already from 768px, for rows that carry an amount and a state beside the name (Invoices). Without it
   * the list is 17rem, and 20rem from 1280px.
   */
  wideList?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-headerless={headerless}
      data-view={view}
      className={`group/split bg-card grid overflow-clip rounded-xl border print:block print:border-0 ${
        wideList
          ? "md:grid-cols-[20rem_minmax(0,1fr)]"
          : "md:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)]"
      }`}
    >
      {/* Printing shows the chosen item only (also from a phone's list screen). */}
      <div className="bg-muted/40 min-w-0 group-data-[view=detail]/split:max-md:hidden md:border-r print:hidden">
        {list}
      </div>
      <div
        className={`flex min-w-0 flex-col group-data-[view=list]/split:max-md:hidden print:flex! ${detailClassName}`}
      >
        <Link
          href={back.href}
          onClick={(e) => {
            e.preventDefault();
            back.onBack();
          }}
          className="text-foreground/80 flex min-h-11 items-center gap-1 px-3 pt-2 text-sm md:hidden print:hidden"
        >
          <ChevronLeft className="size-4" aria-hidden /> {back.label}
        </Link>
        {children}
      </div>
    </div>
  );
}

/**
 * One row of a split view's list: a real link to the item's own address (so it opens in a new tab and works without
 * script); a plain click selects it in place, keeping the search and the scroll.
 */
export function SplitRow({
  href,
  selected,
  onOpen,
  leading,
  title,
  line,
  trailing,
  quiet = false,
  external = false,
}: {
  href: string;
  selected: boolean;
  /** Left out for a link that leaves the page (`external`). */
  onOpen?: () => void;
  leading: ReactNode;
  title: string;
  /** The one line under the name. */
  line: string;
  trailing?: ReactNode;
  quiet?: boolean;
  external?: boolean;
}) {
  function click(e: MouseEvent<HTMLAnchorElement>) {
    // A new tab or window (Ctrl, Cmd, Shift, middle click) is the browser's job.
    if (!onOpen || !isPlainClick(e)) return;
    e.preventDefault();
    onOpen();
  }
  return (
    <a
      href={href}
      onClick={click}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      aria-current={selected ? "page" : undefined}
      className={`grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-2 py-2 text-left ${
        selected ? "bg-card ring-foreground/15 shadow-sm ring-1" : "hover:bg-card/70"
      }`}
    >
      {leading}
      <span className="min-w-0">
        <span
          className={`line-clamp-2 text-sm break-words ${quiet ? "text-foreground/80 font-medium" : "font-semibold"}`}
        >
          {title}
        </span>
        <span className="text-foreground/70 block truncate text-xs">{line}</span>
      </span>
      {/* A link that leaves the app says so: an arrow you can see, and words for a screen reader (walkthrough
          2026-10-25: "Support UseHourly" opened GitHub in a new tab with no sign it would). */}
      {external ? (
        <span className="text-foreground/70 flex items-center">
          <ArrowUpRight aria-hidden className="size-4" />
          <span className="sr-only">(opens in a new tab)</span>
        </span>
      ) : (
        trailing
      )}
    </a>
  );
}

/**
 * A titled group of rows in a split view's list ("To bill · 3" on Clients, "October 2026 · 4" on Invoices): a small
 * caps label and the list it names. `aside` sits at the label's right end (a month's total).
 */
export function SplitGroup({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <p
        id={id}
        className="text-foreground/70 flex items-baseline justify-between gap-2 px-2 pt-2 pb-1 font-mono text-[10.5px] font-semibold tracking-wider uppercase"
      >
        <span>{title}</span>
        {aside && <span className="font-medium tabular-nums">{aside}</span>}
      </p>
      <ul aria-labelledby={id} className="flex flex-col gap-0.5" data-testid={id}>
        {children}
      </ul>
    </>
  );
}

/** The icon tile at the start of a section row (Account, the Year summary). */
export function SplitTile({ icon: Icon, quiet = false }: { icon: LucideIcon; quiet?: boolean }) {
  return (
    <span
      aria-hidden
      className={`bg-card ring-foreground/10 grid size-10 shrink-0 place-items-center rounded-xl ring-1 ${quiet ? "opacity-60" : ""}`}
    >
      <Icon className="size-5" />
    </span>
  );
}

export type SplitSection<Id extends string> = {
  id: Id;
  label: string;
  line: string;
  icon: LucideIcon;
  figure?: string;
  /** A word under the figure that says what it is ("received"); the Year summary uses it. */
  figureLabel?: string;
};

/**
 * A split view of a page's sections whose open one is the address's #part (Account, the Year summary): the sections as
 * rows (a tile, the name, one status line, an optional figure), each a real link to its #address, and the open one on
 * the right. With no #part a wide screen shows `fallback` and a phone shows the list. `after` adds rows to the list.
 */
export function SectionSplit<Id extends string>({
  label,
  sections,
  open,
  fallback,
  back,
  headerless,
  detailClassName,
  after,
  children,
}: {
  /** The list's name for a screen reader ("Account sections"). */
  label: string;
  sections: readonly SplitSection<Id>[];
  open: Id | null;
  fallback: Id;
  back: { href: string; label: string };
  headerless: string;
  detailClassName?: string;
  after?: ReactNode;
  children: ReactNode;
}) {
  const selected = open ?? fallback;
  return (
    <SplitView
      view={open ? "detail" : "list"}
      headerless={headerless}
      back={{ ...back, onBack: () => pushLocationHash(null) }}
      detailClassName={detailClassName}
      wideList={sections.some((s) => s.figure)}
      list={
        // The list stays in view beside a long section: the page scrolls and the list rides along.
        <nav aria-label={label} className="flex flex-col gap-0.5 p-2 md:sticky md:top-24">
          {sections.map((s) => (
            <SplitRow
              key={s.id}
              href={`#${s.id}`}
              selected={s.id === selected}
              onOpen={() => pushLocationHash(s.id)}
              leading={<SplitTile icon={s.icon} />}
              title={s.label}
              line={s.line}
              trailing={
                s.figure &&
                (s.figureLabel ? (
                  <span className="flex flex-col items-end leading-tight">
                    <span className={ROW_FIGURE}>{s.figure}</span>
                    <span className="text-muted-foreground text-xs">{s.figureLabel}</span>
                  </span>
                ) : (
                  <span className={ROW_FIGURE}>{s.figure}</span>
                ))
              }
            />
          ))}
          {after}
        </nav>
      }
    >
      {children}
    </SplitView>
  );
}

/** One section on the right of a split view: its name (the same words as its row) as the heading, a line under it. */
export function SplitPane({
  id,
  title,
  description,
  headClassName = "px-1 pb-4",
  className,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  headClassName?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-heading`} className={className}>
      <div className={headClassName}>
        <h2 id={`${id}-heading`} className="text-xl leading-tight font-bold sm:text-2xl">
          {title}
        </h2>
        {description && <p className="text-foreground/75 mt-2">{description}</p>}
      </div>
      {children}
    </section>
  );
}
