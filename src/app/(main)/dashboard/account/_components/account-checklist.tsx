import { Check, Circle } from "lucide-react";

import { ShareBar } from "@/components/stat-tile";
import { feature } from "@/lib/features";

import type { AccountMe } from "./account-section";

/**
 * What is left to set up on the account: a few small steps, with a bar and a figure that say how many are done. Nothing
 * here moves. Once every step is done there is nothing to say, so it shows nothing.
 */
export function AccountChecklist({ me }: { me: AccountMe }) {
  const all: [string, boolean, string, boolean][] = [
    [
      "Email confirmed",
      !!me.email_verified_at,
      feature("weeklyReminder") || feature("invoiceEmail")
        ? "Unlocks reminders and emailing invoices"
        : "Proves the address is yours",
      true,
    ],
    ["Password or social sign-in", true, "You can always get back in", true],
    ["Friday reminder", me.weekly_reminder, "One email with your week so far", feature("weeklyReminder")],
    ["Picture", !!me.avatar, "Shown beside your name", feature("avatar")],
  ];
  const steps = all.filter(([, , , shown]) => shown);
  const done = steps.filter(([, ok]) => ok).length;
  if (done === steps.length) return null;
  return (
    <section
      aria-label="Account setup"
      className="bg-card ring-foreground/10 flex flex-col gap-3 rounded-3xl p-5 shadow-[var(--shadow-sheet)] ring-1 lg:flex-row lg:items-center lg:gap-5"
    >
      <div className="flex shrink-0 items-center gap-3">
        <ShareBar fraction={done / steps.length} label={`${done} of ${steps.length} set up`} />
        <span className="font-display text-lg font-extrabold tabular-nums">
          {done}/{steps.length}
        </span>
      </div>
      <ul className="grid min-w-0 flex-1 gap-x-6 gap-y-1.5 sm:grid-cols-2">
        {steps.map(([label, ok, hint]) => (
          <li key={label} className="flex items-start gap-2 text-sm">
            <span
              aria-hidden
              className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full ${ok ? "bg-success-bright text-white" : "border-foreground/30 border-2 border-dashed"}`}
            >
              {ok ? <Check className="size-3" /> : <Circle className="size-0" />}
            </span>
            <span className="min-w-0">
              <span className={ok ? "font-semibold" : "text-foreground/80 font-medium"}>{label}</span>
              <span className="text-muted-foreground block text-xs">{hint}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
