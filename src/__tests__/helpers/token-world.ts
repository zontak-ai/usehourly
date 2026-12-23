import { PrismaD1 } from "@prisma/adapter-d1";
import { PrismaClient } from "@prisma/client";

import { appRouter } from "@/server/routers/_app";
import { createCallerFactory } from "@/server/trpc";

import { fakeD1 } from "./fake-d1";

const createCaller = createCallerFactory(appRouter);
const OLD = "2026-01-01T00:00:00.000+00:00";

/**
 * The REAL Prisma client and D1 adapter over a migrated SQLite with two users, u1 and u2, for the account token
 * procedures. Returns the SQLite `db` for raw checks, `as(userId, tv)` for a signed-in caller (`tv` is the account's
 * token_version at sign-in; `as(null)` has no session), and `addOldToken(id, userId)`, which writes a token without a drafts_only value, as a row made before migration 0049
 * reads after it.
 */
export function tokenWorld() {
  const { db, DB } = fakeD1();
  const prisma = new PrismaClient({ adapter: new PrismaD1(DB as never) });
  db.exec(
    `INSERT INTO auth_users (id, name, email, password_hash) VALUES
       ('u1', 'One', 'u1@x.invalid', 'x'), ('u2', 'Two', 'u2@x.invalid', 'x');`,
  );
  const as = (userId: string | null, tv?: number) =>
    createCaller({ session: userId ? ({ user: { id: userId, tv }, expires: "" } as never) : null, prisma });
  const addOldToken = (id: string, userId = "u1") =>
    db
      .prepare("INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, userId, `Old ${id}`, `hash-${id}`, `uh_${id}`, OLD);
  return { db, as, addOldToken };
}
