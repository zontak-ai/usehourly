"use client";

import { useState } from "react";

import { toast } from "sonner";

import { parseBudgetInput } from "@/lib/budget";
import { feature } from "@/lib/features";
import { fileToLogo } from "@/lib/logo";
import { rateCents } from "@/lib/money";
import { toastError } from "@/lib/toast-error";
import { trpc } from "@/lib/trpc";
import { parseWebsite } from "@/lib/web-address";

/** Which project is being edited (one at a time across all clients), its logo draft, and the save. */
export function useProjectEditing() {
  const utils = trpc.useUtils();
  const updateProject = trpc.project.update.useMutation();
  const [editingId, setEditingId] = useState<string | null>(null);
  // undefined = leave the logo alone; null = remove; string = new logo (while a project is being edited).
  const [logoDraft, setLogoDraft] = useState<string | null | undefined>(undefined);

  async function saveProject(e: React.FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // With budgets hidden the form has no budget fields, so nothing about the budget is sent and a stored one stays.
    const withBudget = feature("budgets");
    const unit = fd.get("budgetUnit") === "hours" ? "hours" : "dollars";
    const budgetAmount = withBudget ? parseBudgetInput(String(fd.get("budgetAmount") ?? ""), unit) : undefined;
    if (withBudget && budgetAmount === undefined) {
      return toast.error("Couldn't read that budget. Try 1000 for dollars or 22.5 for hours, or leave it blank.");
    }
    const website = parseWebsite(String(fd.get("website") ?? ""));
    if (!website.ok) return toast.error(website.message); // nothing is sent and the form stays open
    try {
      await updateProject.mutateAsync({
        id,
        name: String(fd.get("name")),
        clientId: String(fd.get("clientId")),
        hourlyRate: rateCents(fd.get("rate")),
        billable: fd.get("billable") === "on",
        ...(withBudget && {
          budgetAmount,
          budgetUnit: unit,
          budgetPeriod: fd.get("budgetPeriod") === "total" ? "total" : "month",
        }),
        logo: logoDraft,
        website: website.url,
      });
      await Promise.all([
        utils.clients.list.invalidate(),
        utils.entry.list.invalidate(),
        utils.entry.drafts.invalidate(), // a draft's line names its client and project
        utils.project.budgets.invalidate(),
        utils.project.logos.invalidate(),
      ]);
      setEditingId(null);
      setLogoDraft(undefined);
      toast.success("Project updated.");
    } catch (err) {
      toastError(err, "Couldn't update that project.");
    }
  }

  async function pickProjectLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      setLogoDraft(await fileToLogo(file, { maxW: 160, maxH: 160 }));
    } catch (err) {
      toastError(err, "Couldn't use that image.");
    }
  }

  function startEditing(id: string) {
    setLogoDraft(undefined);
    setEditingId(id);
  }

  function stopEditing() {
    setEditingId(null);
    setLogoDraft(undefined);
  }

  return {
    editingId,
    logoDraft,
    isSaving: updateProject.isPending,
    saveProject,
    pickProjectLogo,
    removeLogoDraft: () => setLogoDraft(null),
    startEditing,
    stopEditing,
  };
}

export type ProjectEditing = ReturnType<typeof useProjectEditing>;
