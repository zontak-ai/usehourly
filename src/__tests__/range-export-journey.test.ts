import { toast } from "sonner";
import { describe, expect, it, vi } from "vitest";

import { RangeExport } from "@/components/range-export";
import { downloadTimesheetXlsx } from "@/lib/export-xlsx";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * "Export a date range" with time that gives the file nothing to hold (issue 1269). The component runs on the small
 * stand-in for React's hooks (node has no DOM), over a stand-in for the tRPC client whose `entry.list.fetch` answers
 * the rows.
 */

const api = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("sonner", () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock("@/lib/export-xlsx", () => ({ downloadTimesheetXlsx: vi.fn() }));
vi.mock("@/components/currency-provider", () => ({ useAccountCurrency: () => "USD" }));
vi.mock("@/components/project-filter", () => ({ ProjectFilter: () => null }));
vi.mock("@/components/export-everything", () => ({ ExportEverything: () => null }));
vi.mock("@/lib/trpc", () => ({
  trpc: { useUtils: () => ({ entry: { list: { fetch: async () => api.rows } } }) },
}));

describe("Export a date range", () => {
  /** Presses "Export Excel" over the rows, expects that toast, and checks that nothing was downloaded. */
  async function exportsNothing(rows: unknown[], message: RegExp) {
    vi.clearAllMocks();
    api.rows = rows;
    const onClose = vi.fn();
    const panel = screen(mount(RangeExport, { onClose, defaultFrom: "2026-10-01", defaultTo: "2026-10-31" }));

    panel.press("Export Excel");

    await vi.waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringMatching(message)));
    expect(downloadTimesheetXlsx).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  }

  it("with only drafts in the range, says how much time waits and downloads nothing", async () => {
    await exportsNothing(
      [{ id: "d1", project_id: "p1", date: "2026-10-09", minutes: 120, state: "draft" }],
      /^No approved time to export between .+\. 2:00 is waiting in your Inbox\.$/,
    );
  });

  it("with no entries in the range, says there is no time to export", async () => {
    await exportsNothing([], /^No time to export between .+\.$/);
  });
});
