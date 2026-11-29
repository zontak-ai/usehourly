"use client";

import { useState } from "react";

import { toast } from "sonner";

import { SectionCard } from "@/components/section-card";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

import type { AccountMe, EmailEnabled } from "./account-section";

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The evening email of AI-logged time: one checkbox, and a time-zone line while no zone is saved yet. */
export function AgentDigestCard({ me, emailEnabled }: { me: AccountMe; emailEnabled: EmailEnabled }) {
  const utils = trpc.useUtils();
  const setDigest = trpc.account.setAgentDigest.useMutation();
  // Checkboxes respond at once; the saved value takes over when the server answers (or the change is undone).
  const [choice, setChoice] = useState<boolean | null>(null);

  async function save(enabled: boolean, timezone?: string) {
    setChoice(enabled);
    try {
      await setDigest.mutateAsync({ enabled, timezone });
      await utils.account.me.invalidate();
      toast.success(enabled ? "You'll get an email on evenings your AI logs time." : "The evening email is off.");
    } catch (err) {
      toastError(err, "Couldn't save that.");
    } finally {
      setChoice(null);
    }
  }

  const zone = browserZone();
  return (
    <SectionCard
      title="Evening email"
      description="When your AI assistant logs time, one email at 6pm lists what it saved, so you can check or fix it."
    >
      <label className="flex min-h-8 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={choice ?? me.agent_digest}
          disabled={setDigest.isPending || !emailEnabled?.enabled || !me.email_verified_at}
          onChange={(e) => save(e.target.checked, zone)}
        />
        Email me in the evening with the time my AI logged
      </label>
      {me.agent_digest && !me.timezone && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p>Set your time zone so the email comes at 6pm your time.</p>
          <button
            type="button"
            className="h-9 rounded-lg border border-tint-edge bg-tint px-4 font-medium hover:bg-tint-hover"
            disabled={setDigest.isPending}
            onClick={() => save(true, zone)}
          >
            Use {zone}
          </button>
        </div>
      )}
      {emailEnabled && !emailEnabled.enabled && (
        <p className="text-muted-foreground text-xs">
          Email isn&rsquo;t set up on this server yet, so this can&rsquo;t be turned on.
        </p>
      )}
      {emailEnabled?.enabled && !me.email_verified_at && (
        <p className="text-muted-foreground text-xs">Confirm your email address above to turn this on.</p>
      )}
    </SectionCard>
  );
}
