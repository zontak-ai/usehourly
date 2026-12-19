"use client";

import { useState } from "react";

import Link from "next/link";

import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { useIsHydrated } from "@/components/use-is-hydrated";
import { trpc } from "@/lib/trpc";

/**
 * Shows a "Confirm my email" button and confirms the address only when the person clicks it. Mail scanners open links
 * (some even run scripts) but never submit forms, so loading the page must never confirm anything. The button stays
 * disabled until the page has hydrated: a click before then would post the bare form and confirm nothing.
 */
export function VerifyEmail({ token }: { token: string }) {
  const isHydrated = useIsHydrated();
  const verify = trpc.account.verifyEmail.useMutation();
  const [isDone, setIsDone] = useState(false);
  const [message, setMessage] = useState("Click the button to confirm this email address.");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      await verify.mutateAsync({ token });
      setIsDone(true);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't confirm your email.");
    }
  }

  return (
    <div className="space-y-4">
      {!token && <Notice className="p-4">This page needs the link from your email.</Notice>}
      {token && isDone && (
        <Notice className="p-4">
          Thank you. Your email address is confirmed. To keep your account safe we signed it out everywhere, so please
          sign in again. If you did not create this account, reset your password now.
        </Notice>
      )}
      {token && !isDone && (
        <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
          <Notice className="p-4">{message}</Notice>
          <Button type="submit" className="w-full" disabled={!isHydrated || verify.isPending}>
            {verify.isPending ? "Confirming…" : "Confirm my email"}
          </Button>
        </form>
      )}
      {/* A confirmation signs every device out, this one too. */}
      <Link className="block text-center text-sm underline" href={isDone ? "/auth/v2/login" : "/dashboard/account"}>
        {isDone ? "Sign in" : "Go to your account"}
      </Link>
    </div>
  );
}
