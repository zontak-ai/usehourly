import { PrismaD1 } from "@prisma/adapter-d1";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { runHousekeeping } from "@/server/housekeeping";

import { fakeD1 } from "./helpers/fake-d1";

const HOUR = 3600;
const DAY = 24 * HOUR;
const now = 1_800_000_000;
const at = (daysAgo: number) => new Date((now - daysAgo * DAY) * 1000);

async function world() {
  const { DB } = fakeD1();
  const prisma = new PrismaClient({ adapter: new PrismaD1(DB as never) });
  await prisma.authUser.create({ data: { id: "u1", email: "jo@x.invalid", password_hash: "x" } });
  const client = (id: string, daysAgo = 31) =>
    prisma.oauthClient.create({ data: { id, name: id, redirect_uris: "[]", created_at: at(daysAgo) } });
  const token = (
    id: string,
    clientId: string,
    extra: { revoked_at?: number; expires_at?: number; name?: string; oauth_client_id?: string | null },
  ) =>
    prisma.apiToken.create({
      data: { id, user_id: "u1", name: id, token_hash: id, prefix: "uh_", oauth_client_id: clientId, ...extra },
    });
  const code = (id: string, clientId: string, extra: { used_at?: number; expires_at: number }) =>
    prisma.oauthCode.create({
      data: {
        id,
        code_hash: id,
        client_id: clientId,
        user_id: "u1",
        redirect_uri: "x",
        code_challenge: "c",
        access: "read",
        ...extra,
      },
    });
  return { prisma, client, token, code };
}

describe("hourly sweep of idle OAuth clients", () => {
  it("deletes only clients over a day old with no live token and no pending code", async () => {
    const { prisma, client, token, code } = await world();
    for (const id of ["bare", "live", "forever", "revoked", "expired", "pending", "used"]) await client(id);
    const later = now + 31 * DAY;
    await client("young", (now - (later - 23 * HOUR)) / DAY); // 23 hours old on the day of the run
    await token("t1", "live", { expires_at: later + 100 });
    await token("t2", "forever", {});
    await token("t3", "revoked", { revoked_at: now - DAY });
    await token("t4", "expired", { expires_at: later - 100 });
    await code("c1", "pending", { expires_at: later + 100 });
    await code("c2", "used", { expires_at: later + 100, used_at: now });

    const done = await runHousekeeping(prisma, later);

    const left = (await prisma.oauthClient.findMany()).map((c) => c.id).sort();
    expect(left).toEqual(["forever", "live", "pending", "young"]);
    expect(done.oauthClients).toBe(4);
    expect(await prisma.oauthCode.findUnique({ where: { id: "c2" } })).toBeNull();
    expect(await prisma.oauthCode.findUnique({ where: { id: "c1" } })).not.toBeNull();
  });

  it("deletes an app registered 25 hours ago and never used, and keeps one with a live token", async () => {
    const { prisma, client, token } = await world();
    const run = now + 25 * HOUR;
    await client("bare", 0);
    await client("kept", 0);
    await client("fresh", (now - (run - 23 * HOUR)) / DAY);
    await token("t1", "kept", { expires_at: run + 100 });

    const done = await runHousekeeping(prisma, run);

    const left = (await prisma.oauthClient.findMany()).map((c) => c.id).sort();
    expect(left).toEqual(["fresh", "kept"]);
    expect(done.oauthClients).toBe(1);
  });

  it("keeps a client whose only live token is an old one with no client id, matched by name", async () => {
    const { prisma, client, token } = await world();
    const long = "L".repeat(58);
    for (const id of ["legacy", "legacy-revoked", "legacy-expired", "legacy-other-name", long]) await client(id);
    const later = now + 31 * DAY;
    const old = { oauth_client_id: null };
    await token("o1", "", { ...old, name: "legacy (OAuth)", expires_at: later + 100 });
    await token("o2", "", { ...old, name: "legacy-revoked (OAuth)", revoked_at: now - DAY });
    await token("o3", "", { ...old, name: "legacy-expired (OAuth)", expires_at: later - 100 });
    await token("o4", "", { ...old, name: "legacy-other-name", expires_at: later + 100 });
    await token("o5", "", { ...old, name: `${long} (OAuth)`.slice(0, 60), expires_at: later + 100 });

    const done = await runHousekeeping(prisma, later);

    const left = (await prisma.oauthClient.findMany()).map((c) => c.id).sort();
    expect(left).toEqual([long, "legacy"].sort());
    expect(done.oauthClients).toBe(3);
  });

  it("returns the other counts and logs when the client sweep throws", async () => {
    const { prisma } = await world();
    vi.spyOn(prisma, "$queryRawUnsafe").mockRejectedValue(new Error("boom"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const done = await runHousekeeping(prisma, now);
    expect(done.oauthClients).toBe(0);
    expect(done.rateLimits).toBe(0);
    expect(quiet.mock.calls.flat().join(" ")).toContain("housekeeping_sweep_failed");
    quiet.mockRestore();
  });
});
