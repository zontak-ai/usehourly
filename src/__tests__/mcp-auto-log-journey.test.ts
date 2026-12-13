import { beforeEach, describe, expect, it, vi } from "vitest";

import { withMemory } from "./helpers/mcp-world";

vi.mock("@/lib/features", async (orig) =>
  (await import("./helpers/feature-switch")).withFeatures(orig, ["agentAutoLog", "multiDay"]),
);

/**
 * With agentAutoLog on, an assistant saves time in one call: no preview, no "y / edit". Through the real protocol and
 * router; only the database is mocked, with a memory of the entries.
 */

describe("logging time in one call (agentAutoLog on)", () => {
  let s: ReturnType<typeof withMemory>;
  beforeEach(() => {
    s = withMemory();
  });

  const args = { project: "Acme / Website", date: "2026-10-09", duration: "1h30", note: "Fixed the menu" };

  it("tells the assistant to save in one call, in the tools and the prompt", async () => {
    const tools = (await s.rpc("tools/list")).result.tools as { name: string; description: string }[];
    for (const name of ["log_time", "log_time_on_days"]) {
      const description = tools.find((t) => t.name === name)?.description ?? "";
      expect(description).toContain("Save in one call");
      expect(description).not.toContain("Log these");
      expect(description).not.toContain("y / edit");
      expect(description).not.toContain("only after they say yes");
    }
    const prompts = (await s.rpc("prompts/list")).result.prompts as { name: string; description: string }[];
    const description = prompts.find((p) => p.name === "log_session_time")?.description ?? "";
    expect(description).toContain("saved in one call");
    expect(description).not.toContain("getting a yes");

    const prompt = await s.rpc("prompts/get", {
      name: "log_session_time",
      arguments: { date: "2026-10-16", duration: "2h", what: "Moved the back end" },
    });
    const text = prompt.result.messages[0].content.text as string;
    expect(text).toContain("call log_time once (no preview)");
    expect(text).not.toContain("(y / edit)");
    expect(text).not.toContain("Only after I say yes");
  });

  it("log_time saves with one call and no preview before it", async () => {
    const saved = await s.call("log_time", args);
    expect(saved.isError).toBe(false);
    expect(saved.data).toMatchObject({ logged: { minutes: 90, note: "Fixed the menu" } });
    expect(s.stored).toHaveLength(1);
    expect(s.prisma.timeEntry.create).toHaveBeenCalledTimes(1);
    const day = await s.call("list_entries", { from: "2026-10-09", to: "2026-10-09" });
    expect(day.data).toMatchObject({ entries: [{ id: "n1" }] });
  });

  it("log_time_on_days saves 2 days with one call", async () => {
    const saved = await s.call("log_time_on_days", {
      project: "Acme / Website",
      dates: ["2026-10-12", "2026-10-14"],
      minutes: 60,
    });
    expect(saved.isError).toBe(false);
    expect(saved.data).toMatchObject({ created: 2 });
    expect(s.prisma.timeEntry.create).toHaveBeenCalledTimes(2);
  });

  it("a call with preview: true still writes nothing", async () => {
    const preview = await s.call("log_time", { ...args, preview: true });
    expect(preview.data).toMatchObject({ preview: true, would_log: { minutes: 90 } });
    expect(s.prisma.timeEntry.create).not.toHaveBeenCalled();
  });
});
