import { handleSignedTurnOff, refuseGet } from "@/lib/one-click-off";
import { getPrisma } from "@/lib/prisma";
import { verifyUnsubscribeToken } from "@/lib/reminder-token";

export const dynamic = "force-dynamic";

/**
 * Turns the weekly reminder off for one person. The link carries a signed token, so no sign-in is needed.
 * It only acts on POST: mail programs and link scanners open links with GET, and must not unsubscribe anyone.
 * The footer link goes to a page with a button; the "one-click" mail header posts here directly.
 */
export async function POST(req: Request) {
  return handleSignedTurnOff(req, {
    param: "u",
    verify: verifyUnsubscribeToken,
    donePath: "/reminders/off",
    turnOff: async (id) => {
      const prisma = await getPrisma();
      await prisma.authUser.updateMany({ where: { id }, data: { weekly_reminder: false } });
    },
  });
}

export const GET = refuseGet;
