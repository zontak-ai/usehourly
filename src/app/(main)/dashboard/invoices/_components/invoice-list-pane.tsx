"use client";

import { ClientInitial } from "@/components/client-initial";
import { ListSearch } from "@/components/list-search";
import { LoadFailed } from "@/components/load-failed";
import { Pagination } from "@/components/pagination";
import { SEGMENT_CHOSEN, SEGMENT_FILL } from "@/components/segmented-switch";
import { ShowMore } from "@/components/show-more";
import { SplitGroup, SplitRow } from "@/components/split-view";
import { Skeleton } from "@/components/ui/skeleton";
import { writeAddress } from "@/components/write-address";
import { fromISODate } from "@/lib/dates";
import {
  byMonth,
  INVOICE_TABS,
  type InvoiceTab,
  invoicePath,
  invoiceState,
  type ListInvoice,
  type MoneyLine,
} from "@/lib/invoice-list";
import { formatMoney } from "@/lib/money";
import type { Page } from "@/lib/paginate";
import { count } from "@/lib/plural";

import { InvoiceLoadMore, type LoadMore } from "./invoice-load-more";

const monthName = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });

/**
 * The left side of Invoices (2026-10-24): one quiet money line, the tabs, the search, then the invoices under the
 * month they were issued in, one compact row each (number, client, amount, its state in words), a page at a time
 * (on a phone: the first page, and "Show more" adds the next one below). With a `month`, a line above says so and
 * leads back to all months.
 */
export function InvoiceListPane({
  page,
  phone,
  pageSize,
  month,
  isStandIn,
  money,
  counts,
  onRetrySums,
  tab,
  onTab,
  search,
  onSearch,
  onPage,
  selectedId,
  onOpen,
  today,
  colourOf,
  more,
  partialMonth,
}: {
  /** This page of what the tab and the search show (on a phone: pages 1 to this one together). */
  page: Page<ListInvoice>;
  /** A phone: "Show more" under the rows instead of the page buttons. */
  phone: boolean;
  pageSize: number;
  /** The month (`YYYY-MM`) of issue the page is narrowed to, or null for all months. */
  month: string | null;
  /** The rows are the previous choice's, kept until the server answers for the new one. */
  isStandIn: boolean;
  /** Undefined while the sums are loading, and when they failed to load. */
  money: MoneyLine[] | undefined;
  counts: Record<InvoiceTab, number> | undefined;
  /** Set when the sums failed to load and there is nothing to show. */
  onRetrySums?: () => void;
  tab: InvoiceTab;
  onTab: (tab: InvoiceTab) => void;
  search: string;
  onSearch: (q: string) => void;
  onPage: (page: number) => void;
  selectedId: string | null;
  onOpen: (id: string) => void;
  today: string | null;
  colourOf: (clientId: string) => string | undefined;
  /** Set while the server holds more invoices than are loaded: the "Load more" line under the last row. */
  more?: LoadMore;
  /** The month (`YYYY-MM`) the next page may add to: it shows its count, not a sum that would be short. */
  partialMonth?: string;
}) {
  return (
    <section aria-label="Your invoices" className="flex flex-col gap-2 p-2">
      {month && <IssuedIn month={month} />}
      {onRetrySums ? (
        <LoadFailed onRetry={onRetrySums}>Couldn't load the invoice sums.</LoadFailed>
      ) : (
        <MoneyLines lines={money} />
      )}
      {/* Four equal cells, the count under each word: one row on a 320px phone and in the list column. */}
      <div
        role="tablist"
        aria-label="Show invoices"
        className={`${SEGMENT_FILL} grid grid-cols-4 gap-0.5 rounded-xl p-1`}
      >
        {INVOICE_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => onTab(t.id)}
            className={`flex min-h-11 min-w-0 flex-col items-center justify-center rounded-lg px-1 text-[13px] leading-tight font-medium transition-colors ${
              tab === t.id ? SEGMENT_CHOSEN : "text-foreground/75 hover:text-foreground"
            }`}
          >
            {t.label}
            {counts && <span className="font-mono text-[11px] tabular-nums">{counts[t.id]}</span>}
            {/* The height of the count's line, so the tabs do not jump. */}
            {!counts && !onRetrySums && <Skeleton className="h-[13.75px] w-4" />}
          </button>
        ))}
      </div>
      <ListSearch label="Search invoices" value={search} onChange={onSearch} />

      {page.total === 0 ? (
        // A month with nothing late does not say so: another month may hold a late invoice.
        <NoRows isStandIn={isStandIn} isNothingLate={tab === "overdue" && !search && !month} />
      ) : (
        <div className="flex flex-col">
          {byMonth(page.items).map((m) => {
            const sum = m.items.reduce((s, i) => s + i.total_cents, 0);
            const oneCurrency = m.items.every((i) => i.currency === m.items[0].currency);
            return (
              <SplitGroup
                key={m.key}
                id={`invoices-month-${m.key}`}
                title={monthName.format(fromISODate(`${m.key}-01`))}
                aside={
                  oneCurrency && m.key !== partialMonth
                    ? formatMoney(sum, m.items[0].currency)
                    : count(m.items.length, "invoice")
                }
              >
                {m.items.map((i) => (
                  <li key={i.id}>
                    <InvoiceRowLink
                      invoice={i}
                      month={month}
                      selected={i.id === selectedId}
                      onOpen={() => onOpen(i.id)}
                      today={today}
                      colour={i.client_id ? colourOf(i.client_id) : undefined}
                    />
                  </li>
                ))}
              </SplitGroup>
            );
          })}
        </div>
      )}
      {more && page.page === page.pages && <InvoiceLoadMore more={more} />}

      {phone ? (
        <div className="px-1 pt-1 empty:hidden">
          <ShowMore page={page} size={pageSize} onMore={onPage} />
        </div>
      ) : (
        page.pages > 1 && (
          <div className="px-1 pt-1">
            <Pagination page={page} noun="invoices" onPage={onPage} compact />
          </div>
        )
      )}
    </section>
  );
}

/** "Issued in December 2026" and the way back to every month. */
function IssuedIn({ month }: { month: string }) {
  return (
    <div className="text-foreground/75 flex flex-wrap items-center justify-between gap-x-2 px-2 text-xs">
      <p>Issued in {monthName.format(fromISODate(`${month}-01`))}</p>
      <button
        type="button"
        onClick={() => writeAddress({ month: null }, "push")}
        className="text-foreground min-h-11 font-medium underline underline-offset-4 sm:min-h-8"
      >
        Show all months
      </button>
    </div>
  );
}

/** A list without rows. Nothing is known about it while the rows are still the previous choice's. */
function NoRows({ isStandIn, isNothingLate }: { isStandIn: boolean; isNothingLate: boolean }) {
  if (isStandIn) return <Skeleton className="mx-auto my-8 h-5 w-40" />;
  return (
    <p className="text-muted-foreground px-2 py-8 text-center text-sm">
      {isNothingLate ? "Nothing is late. Nice." : "No invoices match that."}
    </p>
  );
}

/**
 * "$95,591.25 paid · $9,143.75 unpaid, $1,312.50 of it late" (late is a part of unpaid), one line per currency, never
 * added across currencies. Without `lines` (still loading) a skeleton of one line's height.
 */
function MoneyLines({ lines }: { lines: MoneyLine[] | undefined }) {
  if (!lines) return <Skeleton className="mx-2 mt-1 h-4" />;
  return (
    <div
      className="text-foreground/75 flex flex-col gap-0.5 px-2 pt-1 text-xs tabular-nums"
      data-testid="invoice-money"
    >
      {lines.map((l) => (
        <p key={l.currency} className="flex flex-wrap gap-x-1">
          <span className="whitespace-nowrap">
            <b className="text-foreground font-semibold">{formatMoney(l.paid, l.currency)}</b> paid ·
          </span>
          <span className="whitespace-nowrap">
            <b className="text-foreground font-semibold">{formatMoney(l.unpaid, l.currency)}</b> unpaid
            {l.late > 0 && ","}
          </span>
          {/* The space after the comma, for the text as copied or read; the gap draws it. */}
          {l.late > 0 && " "}
          {l.late > 0 && (
            <span className="whitespace-nowrap">
              <b className="text-foreground font-semibold">{formatMoney(l.late, l.currency)}</b> of it late
            </span>
          )}
        </p>
      ))}
    </div>
  );
}

function InvoiceRowLink({
  invoice: i,
  month,
  selected,
  onOpen,
  today,
  colour,
}: {
  invoice: ListInvoice;
  month: string | null;
  selected: boolean;
  onOpen: () => void;
  today: string | null;
  colour?: string;
}) {
  const state = invoiceState(i, today);
  return (
    <div data-testid="invoice-row" data-number={i.number} data-state={state.tab}>
      <SplitRow
        href={invoicePath(i.id, month)}
        selected={selected}
        onOpen={onOpen}
        leading={<ClientInitial name={i.client_name} colour={colour} />}
        title={i.number}
        line={i.client_name}
        trailing={
          <span className="flex flex-col items-end">
            <span className="font-mono text-[13px] font-semibold tracking-tight tabular-nums">
              {formatMoney(i.total_cents, i.currency)}
            </span>
            <span className="text-foreground/80 inline-flex items-center gap-1 text-[11px] whitespace-nowrap">
              <span aria-hidden className="size-1.5 rounded-full" style={{ background: state.colour }} />
              {state.words}
            </span>
          </span>
        }
      />
    </div>
  );
}
