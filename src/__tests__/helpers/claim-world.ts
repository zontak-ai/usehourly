import { type Mock, vi } from "vitest";

import { hashApiToken, newApiToken } from "@/lib/api-token";
import { hashToken } from "@/lib/email-token";

import { emailWorld, resetUser } from "./email-world";

type ApiTokenRow = {
  id: string;
  user_id: string;
  name: string;
  token_hash: string;
  access: string;
  token_version: number;
  expires_at: number | null;
  last_used_at: number | null;
  revoked_at: number | null;
  drafts_only: boolean;
  oauth_client_id: string | null;
};
type TeamMemberRow = {
  id: string;
  owner_id: string;
  member_id: string | null;
  token_hash: string | null;
  expires_at: number | null;
  revoked_at: number | null;
};
type Where = Record<string, unknown>;
const matches = (row: object, where: Where) =>
  Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v);

/** A table of rows a claim must keep: its writes are spies that change nothing, so a test can say they never ran. */
const keptTable = (rows: object[]) => ({
  rows,
  deleteMany: vi.fn(async () => ({ count: 0 })),
  updateMany: vi.fn(async () => ({ count: 0 })),
});

/** An updateMany (or update) that changes every row matching `where`, like the database. */
const updateRows = <T extends object>(rows: T[]) =>
  vi.fn(async ({ where, data }: { where: Where; data: Partial<T> }) => {
    const hit = rows.filter((r) => matches(r, where));
    for (const r of hit) Object.assign(r, data);
    return { count: hit.length };
  });

const liveToken = async (id: string, secret: string, oauthClientId: string | null): Promise<ApiTokenRow> => ({
  id,
  user_id: "u0",
  name: id,
  token_hash: await hashApiToken(secret),
  access: "write",
  token_version: 0,
  expires_at: null,
  last_used_at: null,
  revoked_at: null,
  drafts_only: false,
  oauth_client_id: oauthClientId,
});

/** The secrets in u0's two shared links. */
export const TIMESHEET_LINK = "timesheet-link-token-of-u0";
export const INVOICE_LINK = "invoice-link-token-of-u0";

const liveLink = async (id: string, secret: string) => ({
  id,
  user_id: "u0",
  token_hash: await hashToken(secret),
  expires_at: 4e9,
  revoked_at: null as number | null,
  approved_at: null,
});

/** A link table a claim writes to: rows can be read by their token's hash and changed. */
const linkTable = (rows: Awaited<ReturnType<typeof liveLink>>[]) => ({
  findUnique: vi.fn(
    async ({ where }: { where: { token_hash: string } }) => rows.find((r) => r.token_hash === where.token_hash) ?? null,
  ),
  updateMany: updateRows(rows),
});

/**
 * u0's ways in: an MCP token (secret `mcpSecret`), an OAuth-made token, an untraded OAuth code, an invite, a member,
 * a timesheet link and an invoice link.
 */
async function accessRows() {
  const mcpSecret = newApiToken();
  const apiTokens = [await liveToken("mcp", mcpSecret, null), await liveToken("oauth", newApiToken(), "claude")];
  const oauthCodes = [{ id: "code1", user_id: "u0", used_at: null }];
  const teamMembers: TeamMemberRow[] = [
    { id: "invite", owner_id: "u0", member_id: null, token_hash: "invite-hash", expires_at: 4e9, revoked_at: null },
    { id: "member", owner_id: "u0", member_id: "m1", token_hash: null, expires_at: null, revoked_at: null },
  ];
  const timesheetShares = [await liveLink("share1", TIMESHEET_LINK)];
  const invoiceLinks = [await liveLink("link1", INVOICE_LINK)];
  return { mcpSecret, apiTokens, oauthCodes, teamMembers, timesheetShares, invoiceLinks };
}

function accessTables(rows: Awaited<ReturnType<typeof accessRows>>, users: ReturnType<typeof emailWorld>["users"]) {
  const { apiTokens, oauthCodes, teamMembers } = rows;
  return {
    apiToken: {
      updateMany: updateRows(apiTokens),
      update: updateRows(apiTokens),
      findUnique: vi.fn(async ({ where }: { where: { token_hash: string } }) => {
        const row = apiTokens.find((t) => t.token_hash === where.token_hash);
        const owner = row && users.get(row.user_id);
        return row && owner ? { ...row, user: { id: owner.id, token_version: owner.token_version } } : null;
      }),
    },
    oauthCode: {
      deleteMany: vi.fn(async ({ where }: { where: { user_id: string } }) => {
        const before = oauthCodes.length;
        oauthCodes.splice(0, before, ...oauthCodes.filter((c) => c.user_id !== where.user_id));
        return { count: before - oauthCodes.length };
      }),
    },
    teamMember: {
      updateMany: updateRows(teamMembers),
      findFirst: vi.fn(async ({ where }: { where: Where }) => {
        const row = teamMembers.find((m) => matches(m, where));
        return row ? { ...row, clients: [{ client_id: "c1" }] } : null;
      }),
    },
  };
}

/**
 * Returns emailWorld() with the unconfirmed u0 (jo@example.com, or `over` on top) owning 1 client, 1 project, 2 entries,
 * 1 invoice and the ways in from `accessRows`. `failOnce(table, method)` makes the next call to that method throw.
 * `authUser.update` is the LAST write of a claim.
 */
export async function claimWorld(over: Parameters<typeof resetUser>[1] = {}) {
  const w = emailWorld([await resetUser("u0", over)]);
  const rows = await accessRows();
  const data = {
    client: keptTable([{ id: "c1", user_id: "u0" }]),
    project: keptTable([{ id: "p1", user_id: "u0" }]),
    timeEntry: keptTable([
      { id: "e1", user_id: "u0" },
      { id: "e2", user_id: "u0" },
    ]),
    invoice: keptTable([{ id: "i1", user_id: "u0" }]),
  };
  const links = { timesheetShare: linkTable(rows.timesheetShares), invoiceLink: linkTable(rows.invoiceLinks) };
  // The caller emailWorld made reads this same object, so the tables are added to it, not to a copy.
  const prisma = Object.assign(w.prisma, data, accessTables(rows, w.users), links);
  const failOnce = (
    table: "authUser" | "apiToken" | "oauthCode" | "teamMember" | "timesheetShare" | "invoiceLink",
    method: string,
  ) => {
    const fn = (prisma[table] as Record<string, Mock | undefined>)[method];
    if (!fn) throw new Error(`claimWorld has no ${table}.${method}`);
    fn.mockImplementationOnce(async () => {
      throw new Error(`${table}.${method} failed`);
    });
  };
  return { ...w, ...rows, prisma, data, links, failOnce };
}
