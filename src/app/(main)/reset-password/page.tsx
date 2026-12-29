import type { Metadata } from "next";

import { CenteredCard } from "@/components/centered-card";
import { getPrisma } from "@/lib/prisma";
import { resetLinkHasUnconfirmedData } from "@/server/account-claim";

import { ResetPasswordForm } from "./reset-password-form";

export const metadata: Metadata = { title: "Choose a new password · UseHourly", robots: { index: false } };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token: given } = await searchParams;
  const token = typeof given === "string" ? given : "";
  // Only reads: loading the page must never use up the link or change the account.
  const offersStartClean = token !== "" && (await resetLinkHasUnconfirmedData(await getPrisma(), token));
  return (
    <CenteredCard title="Choose a new password">
      <ResetPasswordForm token={token} offersStartClean={offersStartClean} />
    </CenteredCard>
  );
}
