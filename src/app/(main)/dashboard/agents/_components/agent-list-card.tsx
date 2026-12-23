"use client";

import { type ComponentProps, useState } from "react";

import { toast } from "sonner";

import { Pagination } from "@/components/pagination";
import { SectionCard } from "@/components/section-card";
import { TokenRow } from "@/components/token-row";
import { usePageSize } from "@/components/use-page-size";
import { paginate } from "@/lib/paginate";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

type Token = ComponentProps<typeof TokenRow>["token"];

/** Sends what the person does to an agent and loads the list again. */
function useAgentActions() {
  const utils = trpc.useUtils();
  const revoke = trpc.account.revokeApiToken.useMutation();
  const remove = trpc.account.deleteApiToken.useMutation();
  const setDrafts = trpc.account.setDraftsOnly.useMutation();
  const [confirming, setConfirming] = useState<string | null>(null);

  async function send(action: () => Promise<unknown>, { done, failed }: { done?: string; failed: string }) {
    try {
      await action();
      if (done) toast.success(done);
    } catch (err) {
      toastError(err, failed);
    }
    // Also after a failure: the app may have reconnected meanwhile, which replaces the token this list still shows.
    await utils.account.listApiTokens.invalidate();
  }

  return {
    confirming,
    setConfirming,
    isBusy: revoke.isPending || remove.isPending,
    isDraftsBusy: setDrafts.isPending,
    async turnOff({ id, name }: Token) {
      await send(() => revoke.mutateAsync({ id }), {
        done: `${name} is turned off.`,
        failed: "Couldn't turn the agent off.",
      });
      setConfirming(null);
    },
    drop: ({ id, name }: Token) =>
      send(() => remove.mutateAsync({ id }), { done: `${name} is deleted.`, failed: "Couldn't delete the agent." }),
    changeDraftsOnly: ({ id }: Token, draftsOnly: boolean) =>
      send(() => setDrafts.mutateAsync({ id, draftsOnly }), { failed: "Couldn't change Drafts only." }),
  };
}

/** Rows of agents, paged like the invoices: 3 to a page on a phone, 10 on a wide screen. */
function AgentRows({
  tokens,
  noun,
  actions,
}: {
  tokens: Token[];
  noun: string;
  actions: ReturnType<typeof useAgentActions>;
}) {
  const [pageNo, setPageNo] = useState(1);
  const page = paginate(tokens, pageNo, usePageSize());
  return (
    <>
      <ul className="divide-y divide-foreground/10 overflow-hidden rounded-2xl ring-1 ring-foreground/10">
        {page.items.map((t) => (
          <TokenRow
            key={t.id}
            token={t}
            confirming={actions.confirming === t.id}
            busy={actions.isBusy}
            onAsk={() => actions.setConfirming(t.id)}
            onCancel={() => actions.setConfirming(null)}
            onTurnOff={() => void actions.turnOff(t)}
            onDelete={() => void actions.drop(t)}
            onDraftsOnly={(on) => void actions.changeDraftsOnly(t, on)}
            draftsBusy={actions.isDraftsBusy}
          />
        ))}
      </ul>
      <Pagination page={page} noun={noun} onPage={setPageNo} />
    </>
  );
}

/** The connected agents, and folded under them the ones that are turned off or expired. */
export function AgentListCard({ tokens }: { tokens: Token[] }) {
  const actions = useAgentActions();
  const connected = tokens.filter((t) => t.state === "active");
  const notConnected = tokens.filter((t) => t.state !== "active");
  return (
    <SectionCard title="Your agents">
      {connected.length === 0 ? (
        <p className="text-muted-foreground text-sm">No agents connected yet.</p>
      ) : (
        <AgentRows tokens={connected} noun="agents" actions={actions} />
      )}
      {notConnected.length > 0 && (
        <details>
          <summary className="min-h-8 cursor-pointer py-1 font-medium text-sm">
            Not connected ({notConnected.length})
          </summary>
          <div className="mt-2 flex flex-col gap-3">
            <AgentRows tokens={notConnected} noun="not connected" actions={actions} />
          </div>
        </details>
      )}
    </SectionCard>
  );
}
