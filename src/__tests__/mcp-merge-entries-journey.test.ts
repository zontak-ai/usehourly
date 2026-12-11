import { describe, expect, it, vi } from "vitest";

import { entryRow, setup } from "./helpers/mcp-world";

// merge_entries with the merge switch on (the release hides merging). Tools are registered once when the module
// loads, so the switch has to be on before the import: a hoisted mock.
vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["merge"]));

describe("an assistant merges entries", () => {
  it("folds two entries of one day into one, and needs at least two ids", async () => {
    const s = setup();
    s.prisma.timeEntry.findMany.mockResolvedValue([
      entryRow({ id: "a" }),
      entryRow({ id: "b", minutes: 30, note: "more" }),
    ]);
    const merged = await s.call("merge_entries", { ids: ["a", "b"] });
    expect(merged.data).toMatchObject({ id: "a", minutes: 120, merged: 2 });
    expect((await s.call("merge_entries", { ids: ["a"] })).isError).toBe(true);
  });
});
