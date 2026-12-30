"use client";

import { useState } from "react";

import { Plus, UsersRound, X } from "lucide-react";
import { toast } from "sonner";

import { CharactersLeft } from "@/components/characters-left";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NAME_MAX } from "@/lib/names";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";

// No purple (2026-10-24): ocean blue first, then green, amber, red, cyan, slate, pink, lime.
const PALETTE = ["#2563c9", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#64748b", "#ec4899", "#84cc16"];

/**
 * "New client". The way in is the + in the page header; it opens this form as a card at the TOP of the list, and Cancel
 * (or adding the client) closes it. With no clients yet the page shows an empty-state card with a New client button,
 * which opens the same form. `open` is held by the page, because the header button and the card share it.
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
        <form method="post" onSubmit={addClient} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="grid flex-1 gap-1">
            <CharactersLeft length={name.length} max={NAME_MAX} />
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="New client name"
              placeholder="Client name"
              required
              maxLength={NAME_MAX}
              autoFocus
              className="h-11"
            />
          </div>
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
    <EmptyState icon={UsersRound} title="No clients yet" className="py-14">
      <p>The people or companies you do the work for. Each one gets its own projects and rates.</p>
      <Button type="button" variant="primary" onClick={() => setOpen(true)}>
        <Plus /> New client
      </Button>
    </EmptyState>
  );
}
