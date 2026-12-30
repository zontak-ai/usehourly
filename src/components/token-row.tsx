"use client";

import { KeyRound, Power, Trash2 } from "lucide-react";

import { TokenDraftsSwitch } from "@/components/token-drafts-switch";
import { Button } from "@/components/ui/button";

type Token = {
  id: string;
  name: string;
  prefix: string;
  access: string;
  state: string;
  last_used_at: number | null;
  expires_at: number | null;
  draftsOnly: boolean;
};

function when(epoch: number | null): string {
  return epoch
    ? new Date(epoch * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
    : "never";
}

/** What the agent may do, in the person's words: with "Drafts only" on, the time it logs waits for their OK. */
function mayDo({ access, draftsOnly }: Token): string {
  if (access === "read") return "Read";
  return draftsOnly ? "Read and draft" : "Read and write";
}

/**
 * One agent (an access token) as a row: a key icon, its name and fingerprint, what it may do and its last activity.
 * An active one has Turn off, which asks once in the row; one that is turned off or expired has Delete, which goes at
 * once. With onDraftsOnly given, an active row that may write also shows the "Drafts only" box. On a phone the text
 * takes the row's width and Turn off or Delete stands under it.
 */
export function TokenRow({
  token: t,
  confirming,
  busy,
  onAsk,
  onCancel,
  onTurnOff,
  onDelete,
  onDraftsOnly,
  draftsBusy = false,
}: {
  token: Token;
  confirming: boolean;
  busy: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onTurnOff: () => void;
  onDelete: () => void;
  onDraftsOnly?: (draftsOnly: boolean) => void;
  draftsBusy?: boolean;
}) {
  const live = t.state === "active";
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
      <span
        aria-hidden
        className={`grid size-10 shrink-0 place-items-center rounded-full ${live ? "bg-muted text-success" : "bg-muted text-foreground/50"}`}
      >
        <KeyRound className="size-5" />
      </span>
      {/* 4rem is more than the icon and its gap (3.25rem): the text fits beside them, the button does not. */}
      <div className="grid min-w-0 flex-1 gap-0.5 max-sm:basis-[calc(100%-4rem)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-base font-bold">{t.name}</span>
          <span className="bg-muted rounded-full px-2 py-0.5 font-mono text-xs">{t.prefix}…</span>
          <span
            className={`rounded-full px-2 py-0.5 font-mono text-[11px] tracking-widest uppercase ${
              live ? "bg-success-soft text-success" : "bg-destructive/10 text-destructive"
            }`}
          >
            {live ? "Active" : t.state === "revoked" ? "Turned off" : "Expired"}
          </span>
          <span className="text-muted-foreground text-xs">{mayDo(t)}</span>
        </div>
        <span className="text-muted-foreground text-xs">
          Last activity {when(t.last_used_at)} · {t.expires_at ? `expires ${when(t.expires_at)}` : "never expires"}
        </span>
        {onDraftsOnly && <TokenDraftsSwitch token={t} busy={draftsBusy} onChange={onDraftsOnly} />}
      </div>
      {live && confirming && (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <span className="text-sm">It stops working right away. Time it logged stays.</span>
          <Button size="sm" variant="danger" disabled={busy} onClick={onTurnOff}>
            Yes, turn off
          </Button>
          <Button size="sm" variant="cancel" onClick={onCancel}>
            Keep it
          </Button>
        </div>
      )}
      {live && !confirming && (
        <Button
          size="sm"
          variant="outline"
          className="max-sm:ml-13"
          disabled={busy}
          aria-label={`Turn off ${t.name}`}
          onClick={onAsk}
        >
          <Power aria-hidden /> Turn off
        </Button>
      )}
      {!live && (
        <Button
          size="sm"
          variant="outline"
          className="max-sm:ml-13"
          disabled={busy}
          aria-label={`Delete ${t.name}`}
          onClick={onDelete}
        >
          <Trash2 aria-hidden /> Delete
        </Button>
      )}
    </li>
  );
}
