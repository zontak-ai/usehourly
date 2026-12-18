type ScopeClient = { id: string; projects: { id: string }[] };

type ShareCreateOptions = {
  from: string;
  to: string;
  /** "" = nothing chosen yet, "all" = everything, "c:<id>" = one client, "p:<id>" = one project. */
  scope: string;
  includeNotes: boolean;
  includeAmounts: boolean;
  expiresInDays: number;
  clients: ScopeClient[];
};

type ShareCreateInput = {
  from: string;
  to: string;
  includeNotes: boolean;
  expiresInDays: number;
  includeAmounts: boolean;
  clientId?: string;
  projectId?: string;
};

/**
 * The one client a share scope belongs to: the client itself for "c:<id>", the owning client for "p:<id>".
 * Returns undefined when the scope covers every client or names a client or project that is not in `clients`.
 */
export function amountsClientId(scope: string, clients: ScopeClient[]): string | undefined {
  const id = scope.slice(2);
  if (scope.startsWith("c:")) return clients.find((client) => client.id === id)?.id;
  if (scope.startsWith("p:")) return clients.find((client) => client.projects.some((p) => p.id === id))?.id;
  return undefined;
}

/**
 * Builds the request the share form sends to timesheetShare.create. Amounts are on only when the box is ticked and
 * the scope belongs to one client; a project scope then also names its client, which the server needs for the bill.
 */
export function shareCreateInput(options: ShareCreateOptions): ShareCreateInput {
  const { from, to, scope, includeNotes, expiresInDays } = options;
  const billedClientId = options.includeAmounts ? amountsClientId(scope, options.clients) : undefined;
  const input: ShareCreateInput = {
    from,
    to,
    includeNotes,
    expiresInDays,
    includeAmounts: billedClientId !== undefined,
  };
  if (scope.startsWith("c:")) input.clientId = scope.slice(2);
  if (scope.startsWith("p:")) {
    input.projectId = scope.slice(2);
    if (billedClientId !== undefined) input.clientId = billedClientId;
  }
  return input;
}
