import { createElement, type ReactNode } from "react";

import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PaidPanel } from "@/app/(main)/dashboard/invoices/_components/paid-panel";
import { EntryRow } from "@/components/day/entry-row";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * Issue 1323: a date in a wrong year is easy to see and to correct. The entry row writes the year of a day that is not
 * in the current one, and the paid panel keeps a refused date in its box. The server's limits are in the journeys of
 * each procedure. Issue 1454: the paid panel points out a date before the invoice's date, and still saves it.
 */

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/ui/button", () => ({ Button: "button" }));
vi.mock("@/components/ui/input", () => ({ Input: "input" }));
vi.mock("@/components/ui/label", () => ({ Label: "label" }));
vi.mock("@/components/day/entry-badges", () => ({ EntryBadges: () => null }));
vi.mock("@/components/delete-entry-dialog", () => ({ DeleteEntryConfirm: () => null }));
vi.mock("@/components/folded-note", () => ({ FoldedNote: () => null }));
vi.mock("@/components/inline-note", () => ({ InlineNote: () => null }));
vi.mock("@/components/project-logo", () => ({ ProjectMark: () => null, useProjectLogos: () => ({}) }));
vi.mock("@/components/time-reward", () => ({ useJustLogged: () => false }));
vi.mock("@/components/use-running-minutes", () => ({ useRunningMinutes: () => 0 }));
vi.mock("@/components/use-optimistic-entries", () => ({
  useOptimisticEntries: () => ({ patch: async () => () => undefined }),
}));
vi.mock("@/lib/trpc", () => {
  const done = async () => undefined;
  const query = { invalidate: done };
  return {
    trpc: {
      useUtils: () => ({
        entry: { list: query, drafts: query },
        project: { budgets: query },
        client: { entry: { update: { mutate: done } } },
      }),
      entry: { update: { useMutation: () => ({ isPending: false, mutateAsync: done }) } },
      clients: { list: { useQuery: () => ({ data: [] }) } },
    },
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const entryOn = (date: string) => ({
  id: "e1",
  project_id: "p1",
  date,
  minutes: 60,
  note: "Menu",
  started_at: null,
  project: { name: "Website", client: { name: "Acme", color: "#111111" } },
});

const row = (date: string) => screen(mount(EntryRow, { entry: entryOn(date), lead: "date" as const }));

/** Moves a row's entry with its edit form and presses Undo; answers the two messages. */
async function moveAndUndo(from: string, to: string) {
  const page = row(from);
  page.press("Edit");
  page.form().onSave({ projectId: "p1", date: to, note: "Menu", duration: "1:00", minutes: 60 });
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
  const [movedTo, options] = vi.mocked(toast.success).mock.calls[0];
  const undo = options?.action as unknown as { onClick: () => void }; // sonner types the action as any node
  undo.onClick();
  await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
  return { movedTo, movedBack: vi.mocked(toast.success).mock.calls[1][0] };
}

describe("the entry row names the year of another year", () => {
  it("leads with the year for a day of last year, and without one for a day of this year", () => {
    expect(row("2025-12-20").text()).toContain("2025");
    expect(row("2026-12-20").text()).not.toContain("2026");
  });

  it("says the year a moved entry went to, and none for the way back into this year", async () => {
    const { movedTo, movedBack } = await moveAndUndo("2026-12-20", "2025-12-21");
    expect(movedTo).toMatch(/^Moved to .*2025/);
    expect(movedBack).toMatch(/^Moved back to /);
    expect(movedBack).not.toContain("2026");
  });

  it("says the year on the way back when the entry came from another year", async () => {
    const { movedTo, movedBack } = await moveAndUndo("2025-12-20", "2026-12-21");
    expect(movedTo).not.toContain("2026");
    expect(movedBack).toMatch(/^Moved back to .*2025/);
  });
});

describe("the paid panel", () => {
  async function pressSave(saved: boolean) {
    const onSave = vi.fn(async () => saved);
    const onClose = vi.fn();
    const invoice = { number: "INV-2026-001", issue_date: "2026-12-29", paid_date: null };
    const panel = (): ReactNode =>
      createElement(PaidPanel, { invoice, today: "2026-12-29", onSave, onClose, busy: false });
    screen(mount(panel, {})).press("Save");
    await new Promise((settled) => setImmediate(settled));
    expect(onSave).toHaveBeenCalledWith("2026-12-29");
    return onClose;
  }

  it("stays open when the date was refused, and closes when it was saved", async () => {
    expect(await pressSave(false)).not.toHaveBeenCalled();
    expect(await pressSave(true)).toHaveBeenCalledOnce();
  });

  const DATE_FIELD = "Date the money arrived";
  const BEFORE_ISSUE = "This is before the invoice's date, January 2, 2027. It will count toward 2026.";

  /** The panel of an invoice issued on 2027-01-02, opened that same day. It is mounted itself, so it keeps its date. */
  function openPanel(paid_date: string | null = null) {
    const onSave = vi.fn(async () => true);
    const onClose = vi.fn();
    const invoice = { number: "INV-2027-001", issue_date: "2027-01-02", paid_date };
    const page = screen(mount(PaidPanel, { invoice, today: "2027-01-02", onSave, onClose, busy: false }));
    return { page, onSave, onClose };
  }

  it("#1454: says that a date is before the invoice's date, and still saves it", async () => {
    const { page, onSave, onClose } = openPanel();
    page.type("2026-01-02", DATE_FIELD);
    expect(page.announced()).toBe(BEFORE_ISSUE);

    page.press("Save");
    await new Promise((settled) => setImmediate(settled));
    expect(onSave).toHaveBeenCalledWith("2026-01-02");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("#1454: keeps an empty status line for a date on or after the invoice's date, and for an empty box", () => {
    const { page } = openPanel();
    expect(page.byRole("status")).toEqual([""]);
    page.type("2027-01-03", DATE_FIELD);
    expect(page.byRole("status")).toEqual([""]);
    page.type("2027-01-01", DATE_FIELD);
    expect(page.announced()).not.toBe("");
    page.type("2027-01-02", DATE_FIELD);
    expect(page.byRole("status")).toEqual([""]);
    page.type("", DATE_FIELD);
    expect(page.byRole("status")).toEqual([""]);
  });

  it("#1454: says it as soon as the panel of a payment dated before the invoice opens", () => {
    expect(openPanel("2026-01-02").page.announced()).toBe(BEFORE_ISSUE);
  });
});
