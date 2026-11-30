import { handleSignedTurnOff, refuseGet } from "@/lib/one-click-off";
import { getPrisma } from "@/lib/prisma";
import { verifyAgentDigestOffToken } from "@/lib/reminder-token";

export const dynamic = "force-dynamic";

/**
 * Turns the evening email of AI-logged time off for one person. The link carries a signed token, so no sign-in is needed.
 * It only acts on POST: mail programs and link scanners open links with GET, and must not unsubscribe anyone.
 * The footer link goes to a page with a button; the "one-click" mail header posts here directly.
 */
export async function POST(req: Request) {
  return handleSignedTurnOff(req, {
    param: "u",
    verify: verifyAgentDigestOffToken,
    donePath: "/agent-digest/off",
    turnOff: async (id) => {
      const prisma = await getPrisma();
      await prisma.authUser.updateMany({ where: { id }, data: { agent_digest: false } });
    },
  });
}

export const GET = refuseGet;
