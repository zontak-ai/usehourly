import { handleSignedTurnOff, refuseGet } from "@/lib/one-click-off";
import { getPrisma } from "@/lib/prisma";
import { verifyStopEmailToken } from "@/lib/reminder-token";
import { suppressEmails } from "@/server/invoice-mail";

export const dynamic = "force-dynamic";

/**
 * Stops invoice emails to one address for good, whoever sent them. The link carries a signed token, so no sign-in is
 * needed. It only acts on POST: mail programs and link scanners open links with GET and must not unsubscribe anyone.
 * The footer link goes to a page with a button; the "one-click" mail header posts here directly.
 */
export async function POST(req: Request) {
  return handleSignedTurnOff(req, {
    param: "e",
    verify: verifyStopEmailToken,
    donePath: "/stop-emails",
    turnOff: async (email) => suppressEmails(await getPrisma(), [email], "asked-to-stop"),
  });
}

export const GET = refuseGet;
