import { describe, expect, it, vi } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { entryRow, outputChecked, setup } from "./helpers/mcp-world";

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
    // What the token's two raw statements answer with: the rows it may merge, then the rows it changed.
    s.prisma.$queryRaw.mockResolvedValue(["a", "b"].map((id) => ({ id, state: "confirmed", decision: null })));
    const merged = await s.call("merge_entries", { ids: ["a", "b"] });
    expect(merged.data).toMatchObject({ id: "a", minutes: 120, merged: 2 });
    expect(outputChecked.has("merge_entries")).toBe(true); // `call` matched it against OUTPUT_SCHEMAS
    expect((await s.call("merge_entries", { ids: ["a"] })).isError).toBe(true);
  });

  it("is offered with honest hints and an output schema, and the instructions name it", async () => {
    const s = setup();
    const { tools } = (await s.rpc("tools/list")).result as {
      tools: { name: string; annotations: Record<string, boolean> }[];
    };
    const names = tools.map((t) => t.name);
    expect(Object.keys(OUTPUT_SCHEMAS).sort()).toEqual([...names].sort());
    expect(tools.find((t) => t.name === "merge_entries")?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    const init = await s.rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    expect(init.result.instructions).toContain("merge_entries");
  });
});
