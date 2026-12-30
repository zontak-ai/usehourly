"use client";

import { ClientInitial } from "@/components/client-initial";
import { ListSearch } from "@/components/list-search";
import { SplitGroup, SplitRow } from "@/components/split-view";
import { WaitingLink } from "@/components/waiting-link";
import { clientPath } from "@/lib/client-list";

import type { ClientRow } from "./client-types";

export type ListItem = {
  client: ClientRow;
  /** The line under the name: "4:15 this month", "quiet for 3 weeks". */
  line: string;
  /** What is waiting to be billed, written in the client's currency (only in "To bill"). */
  amount?: string;
  /** The waiting hours on projects without an hourly rate, like "2:00" (only in "To bill"). */
  noRate?: string;
  quiet?: boolean;
  /** This month's time in drafts, which `line` leaves out. */
  waitingMinutes?: number;
};

/**
 * The left half of the split view: a search, then "To bill · N" (each client with its amount, and its hours without a
 * rate) and "All billed up · N". Each row is a real link to the client's own address (so it opens in a new tab and works without script); a plain
 * click selects it in place, keeping the search and the scroll.
 */
export function ClientListPane({
  toBill,
  billed,
  selectedId,
  search,
  onSearch,
  showSearch,
  onOpen,
}: {
  toBill: ListItem[];
  billed: ListItem[];
  selectedId: string | null;
  search: string;
  onSearch: (value: string) => void;
  showSearch: boolean;
  onOpen: (id: string) => void;
}) {
  const nothing = toBill.length + billed.length === 0;
  return (
    <div className="flex flex-col gap-1 p-2">
      {showSearch && (
        <ListSearch label="Search clients and projects" value={search} onChange={onSearch} className="mb-1" />
      )}
      {nothing && search && (
        <p className="text-muted-foreground px-2 py-4 text-center text-sm">No client or project matches that.</p>
      )}
      <Group title="To bill" items={toBill} selectedId={selectedId} onOpen={onOpen} />
      <Group title="All billed up" items={billed} selectedId={selectedId} onOpen={onOpen} />
    </div>
  );
}

function Group({
  title,
  items,
  selectedId,
  onOpen,
}: {
  title: string;
  items: ListItem[];
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <SplitGroup id={`clients-group-${title.replace(/\s+/g, "-").toLowerCase()}`} title={`${title} · ${items.length}`}>
      {items.map((item) => (
        <li key={item.client.id}>
          <Row item={item} selected={item.client.id === selectedId} onOpen={onOpen} />
          {/* Beside the row, not inside it: the row is a link itself. Indented to the row's text. */}
          <WaitingLink minutes={item.waitingMinutes ?? 0} className="ml-15" />
        </li>
      ))}
    </SplitGroup>
  );
}

function Row({ item, selected, onOpen }: { item: ListItem; selected: boolean; onOpen: (id: string) => void }) {
  const { client: c } = item;
  return (
    <SplitRow
      href={clientPath(c.id)}
      selected={selected}
      onOpen={() => onOpen(c.id)}
      leading={<ClientInitial name={c.name} colour={c.color} quiet={item.quiet} />}
      title={c.name}
      line={item.line}
      quiet={item.quiet}
      trailing={<Waiting amount={item.amount} noRate={item.noRate} />}
    />
  );
}

/** The right end of a row: the money, or the hours without a rate when there is no money; a small line names them. */
function Waiting({ amount, noRate }: Pick<ListItem, "amount" | "noRate">) {
  const figure = amount ?? noRate;
  if (!figure) return null;
  return (
    <span className="flex flex-col items-end">
      <span className="font-mono text-[13px] font-semibold tracking-tight tabular-nums">{figure}</span>
      {noRate && (
        <span className="text-foreground/70 text-xs whitespace-nowrap">
          {amount ? `+ ${noRate} no rate` : "no rate"}
        </span>
      )}
    </span>
  );
}
