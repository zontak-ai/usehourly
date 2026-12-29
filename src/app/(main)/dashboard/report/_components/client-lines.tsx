"use client";

import { type ReactNode, useId, useState } from "react";

import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import { cn } from "cn";
import { ChevronDown } from "lucide-react";

import { CardTitle } from "@/components/card-title";
import { useMoney } from "@/components/currency-provider";
import { HeaderCard } from "@/components/header-card";
import { LoadFailed } from "@/components/load-failed";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDuration } from "@/lib/duration";
import { PALETTE } from "@/lib/palette";
import { trpc } from "@/lib/trpc";
import type { AppRouter } from "@/server/routers/_app";

type ClientLine = inferRouterOutputs<AppRouter>["totals"]["summary"]["clients"][number];
type Figures = Pick<ClientLine, "minutes" | "earnedCents" | "paidCents" | "unpaidCents" | "notInvoicedCents">;
/** What `totals.clientProjects` is asked, apart from the client: the period and currency of the lines shown. */
type Question = Omit<inferRouterInputs<AppRouter>["totals"]["clientProjects"], "clientId">;

/** The three parts of a bar, in its order, with their colours from the legend (docs/ui-spec.md). */
const PARTS = [
  { id: "paid", word: "Paid", field: "paidCents", colour: PALETTE.money.paid },
  { id: "unpaid", word: "Unpaid", field: "unpaidCents", colour: PALETTE.money.waiting },
  { id: "notInvoiced", word: "Not invoiced", field: "notInvoicedCents", colour: PALETTE.soft },
] as const;

/** Name, hours, earned and bar: the client lines and the project rows share these columns. */
const COLUMNS =
  "grid grid-cols-[minmax(0,1fr)_auto_auto_3rem] gap-x-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_12rem] sm:gap-x-4";
const ROW = "col-span-full grid grid-cols-subgrid items-center";
const FIGURE = "text-right font-mono text-xs whitespace-nowrap tabular-nums sm:text-sm";

/** One line per client with its paid, unpaid and not invoiced bar; a press on a line shows that client's projects. */
export function ClientLines({ clients, question }: { clients: ClientLine[]; question: Question }) {
  const id = useId();
  const [openIds, setOpenIds] = useState<readonly string[]>([]);
  const toggle = (clientId: string) =>
    setOpenIds((ids) => (ids.includes(clientId) ? ids.filter((open) => open !== clientId) : [...ids, clientId]));

  return (
    <HeaderCard className="mt-4" label="Clients" header={<CardTitle title="Clients" />}>
      <div className="text-foreground/75 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {PARTS.map((part) => (
          <span key={part.id} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: part.colour }} />
            {part.word}
          </span>
        ))}
      </div>
      <ul className={COLUMNS}>
        {clients.map((line) => {
          const open = openIds.includes(line.clientId);
          const panel = `${id}-${line.clientId}`;
          return (
            <li key={line.clientId} className={cn(ROW, "border-t")}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? panel : undefined}
                onClick={() => toggle(line.clientId)}
                className={cn(
                  ROW,
                  "hover:bg-muted/60 focus-visible:ring-ring/50 relative min-h-11 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-inset",
                )}
              >
                <LineCells name={line.client} figures={line}>
                  <ChevronDown
                    aria-hidden
                    className={cn("text-muted-foreground size-4 shrink-0 transition-transform", open && "rotate-180")}
                  />
                </LineCells>
              </button>
              {open && (
                <div id={panel} className={ROW}>
                  <ClientProjects question={{ ...question, clientId: line.clientId }} client={line.client} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </HeaderCard>
  );
}

/** The cells of one line. The hidden words and commas make the line read well to a screen reader. */
function LineCells({ name, figures, children }: { name: string; figures: Figures; children?: ReactNode }) {
  const money = useMoney();
  return (
    <>
      <span className={cn("flex min-w-0 items-center gap-1 text-sm", !children && "pl-5")}>
        {children}
        <span data-cell="name" className="truncate">
          {name}
        </span>
        <span className="sr-only">, </span>
      </span>
      <span data-cell="hours" className={FIGURE}>
        {formatDuration(figures.minutes)}
        <span className="sr-only"> hours, </span>
      </span>
      <span data-cell="earned" className={FIGURE}>
        {money(figures.earnedCents)}
        <span className="sr-only"> earned, </span>
      </span>
      <StatusBar figures={figures} />
    </>
  );
}

/** How the earned amount splits into the three parts: a bar to see, and the amounts in words for a screen reader. */
function StatusBar({ figures }: { figures: Figures }) {
  const money = useMoney();
  return (
    <span data-cell="bar">
      <span aria-hidden className="bg-muted flex h-1.5 gap-px overflow-hidden rounded-full">
        {PARTS.map(
          (part) =>
            figures[part.field] > 0 && (
              <span
                key={part.id}
                data-part={part.id}
                className="min-w-0.5 basis-0"
                style={{ flexGrow: figures[part.field], backgroundColor: part.colour }}
              />
            ),
        )}
      </span>
      <span className="sr-only">
        {PARTS.map((part) => `${money(figures[part.field])} ${part.word.toLowerCase()}`).join(", ")}
      </span>
    </span>
  );
}

/** One client's projects, loaded when its line is opened. */
function ClientProjects({ question, client }: { question: Question & { clientId: string }; client: string }) {
  const projects = trpc.totals.clientProjects.useQuery(question);
  if (!projects.data) {
    return (
      <div className="col-span-full py-1">
        {projects.error ? (
          <LoadFailed onRetry={() => void projects.refetch()}>Couldn't load the projects.</LoadFailed>
        ) : (
          <Skeleton className="h-9 w-full" />
        )}
      </div>
    );
  }
  // Possible when the client's time changed elsewhere after the lines were loaded.
  if (projects.data.projects.length === 0) {
    return <p className="text-foreground/75 col-span-full py-2 pl-5 text-sm">No hours to show for this client.</p>;
  }
  return (
    <ul aria-label={`Projects of ${client}`} className={ROW}>
      {projects.data.projects.map((row) => (
        <li key={row.projectId} className={cn(ROW, "text-foreground/85 relative min-h-9")}>
          <LineCells name={row.project} figures={row} />
        </li>
      ))}
    </ul>
  );
}
