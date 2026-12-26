import type { Metadata } from "next";

import { CenteredCard } from "@/components/centered-card";
import { confirmLinkNeedsPassword } from "@/server/account-claim";
import { createContext } from "@/server/context";

import { VerifyEmail } from "./verify-email";

export const metadata: Metadata = { title: "Confirm your email · UseHourly", robots: { index: false } };

/** Whether the form for this link asks for a new password. Only reads: loading the page must never confirm anything. */
async function needsNewPassword(token: string) {
  const { session, prisma } = await createContext();
  return confirmLinkNeedsPassword(prisma, token, session?.user?.id);
}

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token: given } = await searchParams;
  const token = typeof given === "string" ? given : "";
  return (
    <CenteredCard title="Confirm your email">
      <VerifyEmail token={token} needsPassword={token !== "" && (await needsNewPassword(token))} />
    </CenteredCard>
  );
}
