"use client";

import { useState } from "react";

import { UsersRound, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

// No purple (2026-10-24): ocean blue first, then green, amber, red, cyan, slate, pink, lime.
const PALETTE = ["#2563c9", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#64748b", "#ec4899", "#84cc16"];

/**
 * "New client". The way in is the + in the page header; it opens this form as a card at the TOP of the list, and Cancel
 * (or adding the client) closes it. With no clients yet the page shows the big dashed empty-state card instead, which
 * opens the same form. `open` is held by the page, because the header button and the card share it.
 */
export function NewClientCard({
  clientCount,
  open,
  onOpenChange,
  onCreated,
}: {
  clientCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The new client's id, so the page can open its profile. */
  onCreated?: (id: string) => void;
}) {
  const utils = trpc.useUtils();
  const createClient = trpc.clients.create.useMutation();
  const setOpen = onOpenChange;
  const [name, setName] = useState("");
  const empty = clientCount === 0;

  async function addClient(e: React.FormEvent) {
    e.preventDefault();
    try {
      const created = await createClient.mutateAsync({ name, color: PALETTE[clientCount % PALETTE.length] });
      await utils.clients.list.invalidate();
      onCreated?.(created.id);
      setName("");
      setOpen(false);
      toast.success("Client added. Add its projects next.");
    } catch (err) {
      toastError(err, "Couldn't add that client.");
    }
  }

  if (open) {
    return (
      <section
        aria-label="New client"
        className="bg-card flex flex-col gap-3 rounded-3xl border p-3 shadow-[var(--shadow-sheet)]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold">New client</h2>
            <p className="text-foreground/75 text-sm">
              The company or person you do the work for. Add projects to it next.
            </p>
          </div>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-10 shrink-0"
            onClick={() => setOpen(false)}
            aria-label="Cancel"
          >
            <X />
          </Button>
        </div>
        <form method="post" onSubmit={addClient} className="flex flex-col gap-2 sm:flex-row">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="New client name"
            placeholder="Client name"
            required
            maxLength={80}
            autoFocus
            className="h-11 flex-1"
          />
          <Button type="submit" className="h-11" disabled={createClient.isPending}>
            Add client
          </Button>
        </form>
      </section>
    );
  }

  // Once there are clients the + in the header is the way in: no card waits at the foot of the list.
  if (!empty) return null;
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="border-foreground/30 text-muted-foreground hover:border-foreground/50 hover:bg-card hover:text-foreground flex min-h-52 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-center text-sm transition-colors"
    >
      <span className="bg-muted flex size-12 items-center justify-center rounded-full">
        <UsersRound className="size-6" aria-hidden />
      </span>
      <span className="text-foreground font-medium">No clients yet</span>
      <span className="text-foreground font-medium">New client</span>
      <span className="max-w-md">
        The people or companies you do the work for. Each one gets its own projects and rates.
      </span>
    </button>
  );
}
