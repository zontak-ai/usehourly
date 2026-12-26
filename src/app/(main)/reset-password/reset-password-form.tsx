"use client";

import { useState } from "react";

import Link from "next/link";

import { toast } from "sonner";

import { NewPasswordFields } from "@/components/new-password-fields";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

export function ResetPasswordForm({ token }: { token: string }) {
  const reset = trpc.account.resetPassword.useMutation();
  const [done, setDone] = useState(false);

  if (!token) {
    return (
      <Notice className="p-4">
        This page needs the link from your email.{" "}
        <Link className="underline" href="/auth/v2/forgot-password">
          Ask for a new link
        </Link>
        .
      </Notice>
    );
  }

  if (done) {
    return (
      <div className="space-y-4">
        <Notice className="p-4">
          Your password is changed, and you were signed out everywhere. Log in with the new one.
        </Notice>
        <Button asChild className="w-full">
          <Link href="/auth/v2/login">Log in</Link>
        </Button>
      </div>
    );
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const newPassword = String(fd.get("password"));
    if (newPassword !== String(fd.get("again"))) {
      toast.error("The two passwords are not the same.");
      return;
    }
    try {
      await reset.mutateAsync({ token, newPassword });
      setDone(true);
    } catch (err) {
      toastError(err, "Couldn't change your password.");
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <NewPasswordFields />
      <Button type="submit" disabled={reset.isPending}>
        {reset.isPending ? "Saving…" : "Save new password"}
      </Button>
    </form>
  );
}
