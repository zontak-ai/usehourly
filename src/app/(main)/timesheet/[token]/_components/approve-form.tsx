"use client";

import { useState } from "react";

import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSendOnce } from "@/components/use-send-once";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

/** The client's approval: a name and an optional note. No account, nothing is billed here. */
export function ApproveForm({ token }: { token: string }) {
  const router = useRouter();
  const approve = trpc.timesheetShare.approve.useMutation();
  const sendOnce = useSendOnce();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  // The form stays on the screen after a success, until the refreshed page arrives.
  const isSaving = approve.isPending || approve.isSuccess;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    try {
      await sendOnce(async () => {
        await approve.mutateAsync({ token, name, note });
        router.refresh();
      });
    } catch (err) {
      toastError(err, "Couldn't record your approval. Please try again.");
    }
  }

  return (
    <form method="post" onSubmit={submit} className="bg-card flex flex-col gap-3 rounded-xl border p-4 print:hidden">
      <div>
        <h2 className="text-base font-semibold">Do these hours look right?</h2>
        <p className="text-muted-foreground text-sm">
          Type your name to approve them. This only tells {`the sender`} you agree with the hours; nothing is paid or
          billed here.
        </p>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="approver">Your name</Label>
        <Input
          id="approver"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          autoComplete="name"
          required
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="approver-note">A note for them (optional)</Label>
        <Textarea id="approver-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
      </div>
      <Button type="submit" disabled={isSaving || name.trim() === ""} className="self-start">
        {isSaving ? "Saving…" : "Approve these hours"}
      </Button>
    </form>
  );
}
