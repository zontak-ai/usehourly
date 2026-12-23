import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";
import { getPrisma } from "@/lib/prisma";
import { LOGIN_PATH } from "@/lib/route-access";
import { sessionStillValid } from "@/lib/session-version";
import { HOME_TOKENS, homePathFor } from "@/server/home-path";

/** The address every sign-in leads to: it sends each account to its own home. */
export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect(LOGIN_PATH);
  const user = await (await getPrisma()).authUser.findUnique({
    where: { id: session.user.id },
    select: { token_version: true, api_tokens: HOME_TOKENS },
  });
  // The layout makes the same check, but it renders beside this page, not before it.
  if (!user || !sessionStillValid(session.user.tv, user.token_version)) redirect("/api/session-expired");
  redirect(homePathFor(user));
}
