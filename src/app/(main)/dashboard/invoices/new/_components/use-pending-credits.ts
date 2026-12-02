import { trpc } from "@/lib/trpc";

const NONE: never[] = [];

/**
 * The credits kept on the chosen client, oldest first (none while loading or with no client). Always asked again when
 * the form opens: a credit saved or used since the last visit must show as it is now.
 */
export function usePendingCredits(clientId: string | undefined) {
  const query = trpc.clients.pendingCredits.useQuery(
    { clientId: clientId ?? "" },
    { enabled: !!clientId, staleTime: 0, refetchOnMount: "always" },
  );
  return query.data ?? NONE;
}
