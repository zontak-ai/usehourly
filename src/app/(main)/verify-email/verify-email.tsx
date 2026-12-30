"use client";

import { useState } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { NewPasswordFields } from "@/components/new-password-fields";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { useIsHydrated } from "@/components/use-is-hydrated";
import { useSendOnce } from "@/components/use-send-once";
import { trpc } from "@/lib/trpc";

/**
 * Shows a "Confirm my email" button and confirms the address only when the person clicks it. Mail scanners open links
 * (some even run scripts) but never submit forms, so loading the page must never confirm anything. The button stays
 * disabled until the page has hydrated: a click before then would post the bare form and confirm nothing.
 * With `needsPassword`, the same step also sets a new password.
 */
export function VerifyEmail({ token, needsPassword }: { token: string; needsPassword: boolean }) {
  const isHydrated = useIsHydrated();
  const router = useRouter();
  const verify = trpc.account.verifyEmail.useMutation();
  const sendOnce = useSendOnce();
  const [isMismatch, setIsMismatch] = useState(false);
  const isDone = verify.isSuccess;
  const serverError = isMismatch ? null : verify.error;
  const ask = needsPassword
    ? "Choose a new password to confirm this email address."
    : "Click the button to confirm this email address.";
  const notice = isMismatch ? "The two passwords are not the same." : (serverError?.message ?? ask);
  const action = needsPassword ? "Save password and confirm" : "Confirm my email";

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    let newPassword: string | undefined;
    if (needsPassword) {
      const fields = new FormData(e.currentTarget);
      newPassword = String(fields.get("password"));
      const isDifferent = newPassword !== String(fields.get("again"));
      setIsMismatch(isDifferent);
      if (isDifferent) return;
    }
    try {
      await sendOnce(async () => {
        await verify.mutateAsync({ token, newPassword });
      });
    } catch {
      // The page is read again after an error: a session that ended since it was opened makes it ask for a password.
      // `verify.error` shows the message on the page.
      router.refresh();
    }
  }

  return (
    <div className="space-y-4">
      {!token && <Notice className="p-4">This page needs the link from your email.</Notice>}
      {token && isDone && (
        <Notice className="p-4">
          {verify.data.passwordChanged
            ? "Thank you. Your email address is confirmed and your new password is saved. We signed this account out everywhere and turned off the timesheet and invoice links made before. Sign in with your new password."
            : "Thank you. Your email address is confirmed. To keep your account safe we signed it out everywhere, so please sign in again. If you did not create this account, reset your password now."}
          {!verify.data.passwordChanged && verify.variables.newPassword !== undefined
            ? " Your password was not changed."
            : null}
        </Notice>
      )}
      {token && !isDone && (
        <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
          <Notice className="p-4">
            {notice}
            {serverError && (
              <p className="mt-2">
                If it keeps failing, use{" "}
                <Link className="underline" href="/auth/v2/forgot-password">
                  Forgot password
                </Link>
                .
              </p>
            )}
          </Notice>
          {needsPassword && <NewPasswordFields />}
          <Button
            type="submit"
            variant={needsPassword ? "primary" : "default"}
            className="w-full"
            disabled={!isHydrated || verify.isPending}
          >
            {verify.isPending ? "Confirming…" : action}
          </Button>
          {needsPassword && (
            <p className="text-muted-foreground text-center text-sm">
              Did you create this account yourself?{" "}
              <Link className="underline" href="/auth/v2/login">
                Sign in
              </Link>{" "}
              first, then open this link again.
            </p>
          )}
        </form>
      )}
      {/* A confirmation signs every device out, this one too. */}
      {(isDone || !needsPassword) && (
        <Link className="block text-center text-sm underline" href={isDone ? "/auth/v2/login" : "/dashboard/account"}>
          {isDone ? "Sign in" : "Go to your account"}
        </Link>
      )}
    </div>
  );
}
