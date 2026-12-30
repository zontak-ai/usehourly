"use client";

import { useState } from "react";

import Link from "next/link";

import { toast } from "sonner";

import { NewPasswordFields } from "@/components/new-password-fields";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { useIsHydrated } from "@/components/use-is-hydrated";
import { useSendOnce } from "@/components/use-send-once";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

const QUESTION = "This account already has data from before the email was confirmed. Keep it, or start clean?";
const WARNING =
  "Deletes all clients, projects, time entries, invoices and invoice settings in this account. Client credits and hours logged here by team members go too. Expenses stay, but lose their client. This can't be undone.";
const KEPT = "Your password is changed and your data was kept.";
const DELETED =
  "Your password is changed, and the clients, projects, time entries, invoices and invoice settings in this account were deleted.";
const SIGNED_OUT = "You were signed out everywhere. Log in with the new password.";
const CHECK_NAME = "After you log in, check the name on your account: it prints on your invoices.";

type ResetAnswer = {
  readonly ok: boolean;
  readonly dataDeleted?: boolean;
  /** The server's reason for not deleting what was asked. */
  readonly message?: string;
};

/** What the screen says after the reset. */
function doneText({ dataDeleted, message }: ResetAnswer, wasAsked: boolean) {
  if (!wasAsked) return "Your password is changed, and you were signed out everywhere. Log in with the new one.";
  const outcome = dataDeleted ? DELETED : (message ?? KEPT);
  return `${outcome} ${SIGNED_OUT} ${CHECK_NAME}`;
}

/** Keep (picked at first) or Start clean, for a never-confirmed account with data. Picking sends nothing. */
function KeepOrStartClean({
  isStartClean,
  onPick,
  disabled,
}: {
  isStartClean: boolean;
  onPick: (isStartClean: boolean) => void;
  disabled: boolean;
}) {
  const choices = [
    { label: "Keep my data", startsClean: false },
    { label: "Start clean", startsClean: true },
  ];
  return (
    <fieldset disabled={disabled} className="grid gap-1 rounded-lg border p-3">
      <legend className="px-1 text-sm font-medium">{QUESTION}</legend>
      {choices.map(({ label, startsClean }) => (
        <label key={label} className="flex min-h-11 items-center gap-2 text-sm md:min-h-8">
          <input
            type="radio"
            name="data-choice"
            className="size-4 accent-[var(--amber)]"
            checked={isStartClean === startsClean}
            onChange={() => onPick(startsClean)}
          />
          {label}
        </label>
      ))}
      <p aria-live="polite" className="text-destructive pl-6 text-sm">
        {isStartClean && WARNING}
      </p>
    </fieldset>
  );
}

export function ResetPasswordForm({ token, offersStartClean }: { token: string; offersStartClean: boolean }) {
  // Off until the page's script runs: a choice made before then would be lost.
  const isHydrated = useIsHydrated();
  const reset = trpc.account.resetPassword.useMutation();
  const sendOnce = useSendOnce();
  const [isStartClean, setIsStartClean] = useState(false);
  const [done, setDone] = useState("");
  const isOff = !isHydrated || reset.isPending;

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
        <Notice className="p-4">{done}</Notice>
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
      await sendOnce(async () => {
        const answer = await reset.mutateAsync({ token, newPassword, ...(isStartClean && { startClean: true }) });
        setDone(doneText(answer, offersStartClean));
      });
    } catch (err) {
      toastError(err, "Couldn't change your password.");
    }
  }

  const action = isStartClean ? "Delete data and save password" : "Save new password";

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <NewPasswordFields />
      {offersStartClean && <KeepOrStartClean isStartClean={isStartClean} onPick={setIsStartClean} disabled={isOff} />}
      <Button type="submit" variant={isStartClean ? "danger" : "primary"} disabled={isOff}>
        {reset.isPending ? "Saving…" : action}
      </Button>
    </form>
  );
}
