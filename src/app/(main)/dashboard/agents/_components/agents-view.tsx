"use client";

import { useState } from "react";

import Link from "next/link";

import { ApiTokensCard } from "@/components/api-tokens-card";
import { LoadFailed } from "@/components/load-failed";
import { PageShell } from "@/components/page-shell";
import { SectionCard } from "@/components/section-card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trpc } from "@/lib/trpc";

import { AgentListCard } from "./agent-list-card";
import { ConnectAssistant } from "./connect-assistant";

/** The agents that keep the person's timesheet: which are connected and what each may do, and how to connect another. */
export function AgentsView() {
  // Both queries start in this render, so they go out as ONE batched request.
  const me = trpc.account.me.useQuery();
  // An agent approved in another tab shows on return: the default staleTime would hide it for a minute.
  const tokens = trpc.account.listApiTokens.useQuery(undefined, { refetchOnWindowFocus: "always" });
  const [isMakingToken, setIsMakingToken] = useState(false);
  const isLoadFailed = me.isError || tokens.isError;
  // After a failed load an empty list may be out of date: the error is shown, never "No agents connected yet."
  const listed = isLoadFailed && !tokens.data?.length ? undefined : tokens.data;

  function retry() {
    if (me.isError) void me.refetch();
    if (tokens.isError) void tokens.refetch();
  }

  return (
    <PageShell nav="agents" title="Agents" description="Who keeps your timesheet, and what each one may do.">
      <div className="flex flex-col gap-4">
        {isLoadFailed && <LoadFailed onRetry={retry}>Couldn't load your agents.</LoadFailed>}
        {!isLoadFailed && !(me.data && tokens.data) && <Skeleton className="h-60 w-full rounded-3xl" />}
        {me.data?.is_demo && (
          <SectionCard
            title="Create a free account first"
            description="The demo can't connect an agent such as Claude. A free account can."
          >
            <Button asChild variant="outline" className="h-11 self-start px-5">
              <Link href="/dashboard/account#claim">Create a free account</Link>
            </Button>
          </SectionCard>
        )}
        {me.data && !me.data.is_demo && (
          <>
            {listed && <AgentListCard tokens={listed} />}
            <ConnectAssistant />
            {/* Once open it stays open: it holds the new token, which is shown only once. */}
            {isMakingToken ? (
              <ApiTokensCard />
            ) : (
              <Button variant="outline" className="h-11 self-start px-5" onClick={() => setIsMakingToken(true)}>
                Make a token
              </Button>
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}
