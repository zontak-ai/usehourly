"use client";

import { useState } from "react";

import { Check, Copy, Send, X } from "lucide-react";
import { toast } from "sonner";

import { Notice } from "@/components/notice";
import { ShareAmountsField } from "@/components/share-amounts-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { checkRange, describeRange } from "@/lib/export-range";
import { amountsClientId, shareCreateInput } from "@/lib/share-create-input";
import { shareIntroText } from "@/lib/share-intro";
import { approverText, DEFAULT_SHARE_EXPIRY_DAYS, SHARE_EXPIRY_DAYS, type ShareStatus } from "@/lib/timesheet-share";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

const STATUS_LABEL: Record<ShareStatus, string> = {
  waiting: "Waiting for approval",
  approved: "Approved",
  revoked: "Turned off",
  expired: "Expired",
};

/**
 * "Share for sign-off": freezes the hours of a range, plus a bill (rates and total) when Show amounts is ticked for
 * one client, into a private link the client can open without an account, check, print and approve. Lives next to
 * the export buttons on Week and Month and starts on what the screen shows.
 */
export function ShareTimesheet({
  onClose,
  defaultFrom,
  defaultTo,
  projectId: initialProject = "",
}: {
  onClose: () => void;
  defaultFrom: string;
  defaultTo: string;
  projectId?: string;
}) {
  const utils = trpc.useUtils();
  const clients = trpc.clients.list.useQuery();
  const create = trpc.timesheetShare.create.useMutation();
  const revoke = trpc.timesheetShare.revoke.useMutation();
  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(defaultTo);
  // "" = nothing chosen yet, "all" = everything, "c:<id>" = one client, "p:<id>" = one project
  const [scope, setScope] = useState(initialProject ? `p:${initialProject}` : "");
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeAmounts, setIncludeAmounts] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<number>(DEFAULT_SHARE_EXPIRY_DAYS);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const shares = trpc.timesheetShare.list.useQuery();

  const check = checkRange(from, to);
  // With several clients the page must not start on "Everything": that link names every client to each of them.
  const many = (clients.data?.length ?? 0) > 1;
  const needsChoice = many && scope === "";
  // A bill belongs to one client, so amounts can be shown only when the chosen work is all one client's.
  const canShowAmounts = amountsClientId(scope, clients.data ?? []) !== undefined;

  async function make() {
    if (!check.ok || needsChoice) return;
    try {
      const out = await create.mutateAsync(
        shareCreateInput({ from, to, scope, includeNotes, includeAmounts, expiresInDays, clients: clients.data ?? [] }),
      );
      setLink(`${window.location.origin}/timesheet/${out.token}`);
      setCopied(false);
      await utils.timesheetShare.list.invalidate();
    } catch (err) {
      toastError(err, "Couldn't make the link.");
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      toast.info("Select the link and copy it by hand.");
    }
  }

  async function turnOff(id: string) {
    try {
      await revoke.mutateAsync({ id });
      await utils.timesheetShare.list.invalidate();
      toast.success("That link is turned off.");
    } catch (err) {
      toastError(err, "Couldn't turn it off.");
    }
  }

  return (
    <section aria-label="Send hours to a client" className="bg-card flex flex-col gap-4 rounded-xl border p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">Send hours to a client</h2>
          <p className="text-foreground/75 text-sm">
            {shareIntroText({ showsAmounts: canShowAmounts && includeAmounts })}
          </p>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-10 shrink-0"
          onClick={onClose}
          aria-label="Close"
        >
          <X />
        </Button>
      </div>

      {link ? (
        <Notice className="flex flex-col gap-2">
          <p className="text-sm font-medium">Your link is ready. Copy it now: it is shown only once.</p>
          <Input readOnly value={link} onFocus={(e) => e.currentTarget.select()} aria-label="Timesheet link" />
          <div className="flex gap-2">
            <Button type="button" onClick={copy}>
              {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy link"}
            </Button>
            <Button type="button" variant="outline" onClick={() => setLink(null)}>
              Make another
            </Button>
          </div>
        </Notice>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="share-from">From</Label>
              <Input id="share-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="share-to">To</Label>
              <Input id="share-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="share-scope">Which work</Label>
            <select
              id="share-scope"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="border-input bg-card focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-9 w-full rounded-lg border px-3 text-sm outline-none focus-visible:ring-3"
            >
              {many ? (
                <>
                  <option value="" disabled>
                    Choose a client or project…
                  </option>
                  <option value="all">Everything (every client)</option>
                </>
              ) : (
                <option value="">Everything</option>
              )}
              {clients.data?.map((c) => (
                <optgroup key={c.id} label={c.name}>
                  <option value={`c:${c.id}`}>All of {c.name}</option>
                  {c.projects.map((p) => (
                    <option key={p.id} value={`p:${p.id}`}>
                      {p.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            {scope === "all" && many && (
              <p className="text-muted-foreground text-xs">
                This link lists every client and project. To send one client only their own work, choose that client.
              </p>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={includeNotes} onChange={(e) => setIncludeNotes(e.target.checked)} />
            Include my descriptions of what I did
          </label>

          <ShareAmountsField
            canShow={canShowAmounts}
            checked={canShowAmounts && includeAmounts}
            onCheckedChange={setIncludeAmounts}
          />

          <div className="grid gap-1.5">
            <Label htmlFor="share-expiry">Link works for</Label>
            <select
              id="share-expiry"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value))}
              className="border-input bg-card focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 h-9 w-full rounded-lg border px-3 text-sm outline-none focus-visible:ring-3"
            >
              {SHARE_EXPIRY_DAYS.map((d) => (
                <option key={d} value={d}>
                  {d} days
                </option>
              ))}
            </select>
          </div>

          <p className={`text-sm ${check.ok ? "text-muted-foreground" : "text-destructive"}`} aria-live="polite">
            {check.ok ? describeRange(from, to) : check.message}
          </p>

          <Button onClick={make} disabled={!check.ok || needsChoice || create.isPending}>
            <Send /> {create.isPending ? "Making the link…" : "Make a link"}
          </Button>
        </>
      )}

      {shares.data && shares.data.length > 0 && (
        <div className="flex flex-col gap-2 border-t pt-3">
          <p className="text-sm font-medium">Links you've made</p>
          <ul className="flex flex-col gap-2">
            {shares.data.map((s) => (
              <li key={s.id} className="flex items-start justify-between gap-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium break-words">{s.title}</p>
                  <p className="text-muted-foreground text-xs">
                    {s.status === "approved" ? `Approved by ${approverText(s)}` : STATUS_LABEL[s.status]}
                  </p>
                </div>
                {s.status === "waiting" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => turnOff(s.id)}
                    disabled={revoke.isPending}
                  >
                    Turn off
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
