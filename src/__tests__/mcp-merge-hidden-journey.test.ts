import { describe, expect, it } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { entryRow, setup } from "./helpers/mcp-world";

// Merging is hidden in this release (real switches, no features mock): an assistant is not offered merge_entries.
// mcp-merge-entries-journey.test.ts runs the tool with the switch on.
describe("an assistant is not offered merge_entries while merging is hidden", () => {
  it("leaves it out of the tool list and the output schemas", async () => {
    const { tools } = (await setup().rpc("tools/list")).result as { tools: { name: string }[] };
    expect(tools.map((t) => t.name)).not.toContain("merge_entries");
    expect(Object.keys(OUTPUT_SCHEMAS)).not.toContain("merge_entries");
  });

  it("does not name it in the instructions", async () => {
    const init = await setup().rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {} });
    expect(init.result.instructions).toContain("(delete_entry, delete_invoice) and before create_invoice");
    expect(init.result.instructions).not.toContain("merge_entries");
  });

  it("refuses a call to it anyway and touches no entry", async () => {
    const s = setup();
    s.prisma.timeEntry.findMany.mockResolvedValue([entryRow({ id: "a" }), entryRow({ id: "b" })]);
    const r = await s.rpc("tools/call", { name: "merge_entries", arguments: { ids: ["a", "b"] } });
    expect(r.error.code).toBe(-32602); // an unknown tool, the same answer as any other name
    expect(r.result).toBeUndefined();
    expect(s.prisma.timeEntry.update).not.toHaveBeenCalled();
    expect(s.prisma.timeEntry.deleteMany).not.toHaveBeenCalled();
  });
});
