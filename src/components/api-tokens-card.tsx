"use client";

import { useState } from "react";

import { ConnectSnippets } from "@/components/connect-snippets";
import { CopyBox } from "@/components/copy-box";
import { SectionCard } from "@/components/section-card";
import { TokenForm } from "@/components/token-form";
import { Button } from "@/components/ui/button";
import type { ExpiryKey, TokenAccess } from "@/lib/api-token";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

/** Makes a personal access token for an app that cannot log in by itself, and shows it once to copy. */
export function ApiTokensCard() {
  const utils = trpc.useUtils();
  const create = trpc.account.createApiToken.useMutation();
  const [fresh, setFresh] = useState<{ token: string; name: string } | null>(null);

  const endpoint = typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`;

  async function make(v: { name: string; access: TokenAccess; expires: ExpiryKey }) {
    try {
      const made = await create.mutateAsync(v);
      setFresh({ token: made.token, name: made.name });
      await utils.account.listApiTokens.invalidate();
      return true;
    } catch (err) {
      toastError(err, "Couldn't make the token.");
      return false;
    }
  }

  return (
    <SectionCard
      title="Make a token"
      description="A token (also called an API key or access token) lets an app or a script sign in as you. Make one, copy it once, and turn it off whenever you like."
    >
      <TokenForm busy={create.isPending} onMake={make} />

      {fresh && (
        <div className="grid gap-4 rounded-2xl bg-card p-4 ring-2 ring-success/50">
          <p className="font-semibold text-sm">
            Copy your new token now. For safety it is shown only once, and UseHourly keeps just a fingerprint of it.
          </p>
          <CopyBox label={`Token "${fresh.name}"`} text={fresh.token} />
          <ConnectSnippets endpoint={endpoint} token={fresh.token} />
          <Button type="button" variant="outline" className="self-start" onClick={() => setFresh(null)}>
            I've saved it
          </Button>
        </div>
      )}

      <p className="text-muted-foreground text-xs">
        Server address: <span className="font-mono">{endpoint}</span>. An assistant can see and change only your own
        data. It can't change your password or make more tokens.
      </p>
    </SectionCard>
  );
}
