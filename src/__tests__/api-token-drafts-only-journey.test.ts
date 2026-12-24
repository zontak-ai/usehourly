import { describe, expect, it } from "vitest";

import { tokenWorld } from "./helpers/token-world";

/**
 * A new access token starts drafts-only, the token list says so, and the owner can switch it per
 * token. Tokens made before migration 0049 stay as they were. Real Prisma over a migrated SQLite (tokenWorld).
 */

const NEW_TOKEN = { name: "Claude Code", access: "write", expires: "never" } as const;

type World = ReturnType<typeof tokenWorld>;
const stored = (w: World, id: string) =>
  (w.db.prepare("SELECT drafts_only FROM api_tokens WHERE id = ?").get(id) as { drafts_only: number }).drafts_only;
const listed = async (w: World, id: string) =>
  (await w.as("u1").account.listApiTokens()).find((t) => t.id === id)?.draftsOnly;
const allRows = (w: World) => w.db.prepare("SELECT id, drafts_only, revoked_at FROM api_tokens ORDER BY id").all();

describe("a new token", () => {
  it("starts drafts-only, and the owner turns it off and on again", async () => {
    const w = tokenWorld();
    const { id } = await w.as("u1").account.createApiToken(NEW_TOKEN);

    const list = await w.as("u1").account.listApiTokens();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, name: "Claude Code", draftsOnly: true, state: "active" });
    expect(list[0]).not.toHaveProperty("drafts_only");
    expect(stored(w, id)).toBe(1);

    await expect(w.as("u1").account.setDraftsOnly({ id, draftsOnly: false })).resolves.toEqual({ ok: true });
    expect(await listed(w, id)).toBe(false);
    expect(stored(w, id)).toBe(0);

    await expect(w.as("u1").account.setDraftsOnly({ id, draftsOnly: true })).resolves.toEqual({ ok: true });
    expect(await listed(w, id)).toBe(true);
    expect(stored(w, id)).toBe(1);
  });

  it("leaves a token made before the migration as it was, next to a new drafts-only one", async () => {
    const w = tokenWorld();
    w.addOldToken("legacy");
    const { id } = await w.as("u1").account.createApiToken(NEW_TOKEN);

    expect(await listed(w, "legacy")).toBe(false);
    expect(await listed(w, id)).toBe(true);
    expect(stored(w, "legacy")).toBe(0);
  });
});

describe("a token signed out by a password change or Log out on all devices", () => {
  it("is listed as revoked, and one made afterwards as active", async () => {
    const w = tokenWorld();
    const { id: before } = await w.as("u1", 0).account.createApiToken(NEW_TOKEN);
    w.db.exec("UPDATE auth_users SET token_version = 1 WHERE id = 'u1'");
    const signedInAgain = w.as("u1", 1);
    const { id: after } = await signedInAgain.account.createApiToken(NEW_TOKEN);

    const list = await signedInAgain.account.listApiTokens();

    const states = Object.fromEntries(list.map((t) => [t.id, t.state]));
    expect(states).toEqual({ [before]: "revoked", [after]: "active" });
    expect(list[0]).not.toHaveProperty("token_version");
  });
});

describe("who may switch drafts-only", () => {
  it("refuses someone else's token, an unknown id, a revoked token and a caller with no session", async () => {
    const w = tokenWorld();
    const { id: theirs } = await w.as("u2").account.createApiToken(NEW_TOKEN);
    const { id: revoked } = await w.as("u1").account.createApiToken(NEW_TOKEN);
    await w.as("u1").account.revokeApiToken({ id: revoked });

    await expect(w.as("u1").account.setDraftsOnly({ id: theirs, draftsOnly: false })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Token not found.",
    });
    expect(stored(w, theirs)).toBe(1);

    await expect(w.as("u1").account.setDraftsOnly({ id: "no-such-token", draftsOnly: false })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });

    await expect(w.as("u1").account.setDraftsOnly({ id: revoked, draftsOnly: false })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "Token not found.",
    });
    expect(stored(w, revoked)).toBe(1);

    await expect(w.as(null).account.setDraftsOnly({ id: theirs, draftsOnly: false })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(stored(w, theirs)).toBe(1);
  });

  it("refuses an empty or too-long id and changes no row", async () => {
    const w = tokenWorld();
    await w.as("u1").account.createApiToken(NEW_TOKEN);
    w.addOldToken("legacy");
    const before = allRows(w);

    await expect(w.as("u1").account.setDraftsOnly({ id: "", draftsOnly: true })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    await expect(w.as("u1").account.setDraftsOnly({ id: "x".repeat(65), draftsOnly: true })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(allRows(w)).toEqual(before);
  });
});
