"use client";

import { useId } from "react";

/**
 * The "Drafts only" box of one agent (access token): ticked, time it sends waits for the owner's OK.
 * Returns null for a revoked or expired token (the server refuses those) and for one that may only read (it logs nothing).
 */
export function TokenDraftsSwitch({
  token,
  busy,
  onChange,
}: {
  token: { name: string; access: string; state: string; draftsOnly: boolean };
  busy: boolean;
  onChange: (draftsOnly: boolean) => void;
}) {
  const hintId = useId();
  if (token.state !== "active" || token.access === "read") return null;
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
        Time from this agent waits for your OK
      </p>
    </div>
  );
}
