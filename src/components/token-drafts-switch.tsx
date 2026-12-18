"use client";

import { useId } from "react";

import { feature } from "@/lib/features";

/**
 * The "Drafts only" box of one access token: ticked, time sent with that token waits for the owner's OK.
 * Returns null while the agentInbox switch is off, and for a revoked or expired token (the server refuses those).
 */
export function TokenDraftsSwitch({
  token,
  busy,
  onChange,
}: {
  token: { name: string; state: string; draftsOnly: boolean };
  busy: boolean;
  onChange: (draftsOnly: boolean) => void;
}) {
  const hintId = useId();
  if (!feature("agentInbox") || token.state !== "active") return null;
  return (
    <div className="grid">
      <label className="flex min-h-8 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          aria-label={`Drafts only for ${token.name}`}
          aria-describedby={hintId}
          checked={token.draftsOnly}
          disabled={busy}
          onChange={(e) => onChange(e.target.checked)}
        />
        Drafts only
      </label>
      <p id={hintId} className="text-muted-foreground text-xs">
        Time from this token waits for your OK
      </p>
    </div>
  );
}
