import { beforeEach, describe, expect, it } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { entryRow, outputChecked, setup } from "./helpers/mcp-world";

/**
 * An assistant drafts the day's entries, previews them (nothing is written), shows the list and saves only after a
 * yes. Everything goes through the real protocol and router; only the database is mocked, with a small memory of the
 * entries so "nothing written" and "now saved" can be seen through list_entries.
 */

type Where = { date?: { in?: string[]; gte?: string; lte?: string } };
type Stored = ReturnType<typeof entryRow>;

/** A world whose time entries are remembered: create adds one, findMany reads them back by date. */
function withMemory(access = "write") {
  const s = setup({ access });
  const stored: Stored[] = [];
  s.prisma.project.findMany.mockResolvedValue([
    { id: "p1", name: "Website", client_id: "c1", client: { id: "c1", name: "Acme" } },
  ]);
  s.prisma.timeEntry.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    const row = entryRow({ ...data, id: `n${stored.length + 1}` });
    stored.push(row);
    return row;
  });
  s.prisma.timeEntry.findMany.mockImplementation((async ({ where }: { where?: Where } = {}) => {
    const d = where?.date;
    return stored.filter(
      (e) => (!d?.in || d.in.includes(e.date)) && (!d?.gte || e.date >= d.gte) && (!d?.lte || e.date <= d.lte),
    );
  }) as never);
  return { ...s, stored };
}

const sameDraft = (e: Record<string, unknown>) => ({
  date: e.date,
  minutes: e.minutes,
  hours: e.hours,
  note: e.note,
  project: e.project,
  client: e.client,
});

describe("previewing log_time before saving", () => {
  let s: ReturnType<typeof withMemory>;
  beforeEach(() => {
    s = withMemory();
  });

  const args = { project: "Acme / Website", date: "2026-10-09", duration: "1h30", note: "  Fixed the menu  " };

  it("shows exactly what would be saved, writes nothing, then the same call saves the same entry", async () => {
    const preview = await s.call("log_time", { ...args, preview: true });
    expect(preview.isError).toBe(false);
    expect(preview.data).toMatchObject({
      preview: true,
      would_log: {
        date: "2026-10-09",
        minutes: 90,
        hours: 1.5,
        note: "Fixed the menu",
        project: { id: "p1", name: "Website" },
        client: { id: "c1", name: "Acme" },
      },
    });
    expect(preview.data).not.toHaveProperty("logged");
    expect(s.prisma.timeEntry.create).not.toHaveBeenCalled();
    const before = await s.call("list_entries", { from: "2026-10-09", to: "2026-10-09" });
    expect(before.data).toMatchObject({ entries: [] });

    const saved = await s.call("log_time", args);
    const logged = saved.data?.logged as Record<string, unknown>;
    expect(sameDraft(logged)).toEqual(preview.data?.would_log);
    const after = await s.call("list_entries", { from: "2026-10-09", to: "2026-10-09" });
    expect(after.data).toMatchObject({ entries: [{ id: "n1" }] });
    expect(outputChecked.has("log_time")).toBe(true);
  });

  it("takes minutes before duration in a preview, as the save does", async () => {
    const both = { project: "p1", date: "2026-10-09", minutes: 45, duration: "2h" };
    const preview = await s.call("log_time", { ...both, preview: true });
    expect(preview.data).toMatchObject({ would_log: { minutes: 45 } });
    const saved = await s.call("log_time", both);
    expect(saved.data).toMatchObject({ logged: { minutes: 45 } });
  });

  it("refuses a read-only token, and writes nothing", async () => {
    const ro = withMemory("read");
    const r = await ro.call("log_time", { ...args, preview: true });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/read-only/);
    expect(ro.prisma.timeEntry.create).not.toHaveBeenCalled();
  });
});

describe("previewing log_time_on_days before saving", () => {
  let s: ReturnType<typeof withMemory>;
  beforeEach(() => {
    s = withMemory();
    s.stored.push(entryRow({ id: "old", date: "2026-10-13", minutes: 30 }));
  });

  const days = {
    project: "Acme / Website",
    dates: ["2026-10-12", "2026-10-13", "2026-10-13", "2026-10-14"],
    minutes: 60,
  };

  it("lists the days that would be logged and the one it would skip, then saves the same entries", async () => {
    const preview = await s.call("log_time_on_days", { ...days, preview: true });
    expect(preview.data).toMatchObject({
      preview: true,
      project: "Acme / Website",
      minutes: 60,
      skipped: ["2026-10-13"],
    });
    const drafts = preview.data?.would_log as Record<string, unknown>[];
    expect(drafts.map((d) => d.date)).toEqual(["2026-10-12", "2026-10-14"]);
    expect(drafts[0]).toMatchObject({ minutes: 60, hours: 1, project: { id: "p1" }, client: { id: "c1" } });
    expect(s.stored).toHaveLength(1);
    expect(s.prisma.timeEntry.create).not.toHaveBeenCalled();

    const saved = await s.call("log_time_on_days", days);
    expect(saved.data).toMatchObject({ created: 2, skipped: ["2026-10-13"] });
    expect(s.stored).toHaveLength(3);
    const made = s.stored.slice(1).map((e) => ({ date: e.date, minutes: e.minutes, note: e.note }));
    expect(made).toEqual(drafts.map((d) => ({ date: d.date, minutes: d.minutes, note: d.note })));
  });

  it("with skip_existing false lists every date and reads no entries", async () => {
    const reads = s.prisma.timeEntry.findMany.mock.calls.length;
    const preview = await s.call("log_time_on_days", { ...days, skip_existing: false, preview: true });
    expect(preview.data).toMatchObject({ skipped: [] });
    const dates = ((preview.data?.would_log ?? []) as { date: string }[]).map((d) => d.date);
    expect(dates).toEqual(["2026-10-12", "2026-10-13", "2026-10-14"]);
    expect(s.prisma.timeEntry.findMany.mock.calls.length).toBe(reads);
    expect(s.stored).toHaveLength(1);
  });
});

describe("bad input is refused in a preview in the save's own words", () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ["an unknown project", "log_time", { project: "Initech / Rebrand", date: "2026-10-09", minutes: 30 }],
    ["a duration that is not a duration", "log_time", { project: "p1", date: "2026-10-09", duration: "abc" }],
    ["a duration over a day", "log_time", { project: "p1", date: "2026-10-09", duration: "30h" }],
    ["a date that is not real", "log_time", { project: "p1", date: "2026-02-30", minutes: 30 }],
    [
      "one unreal date in the list",
      "log_time_on_days",
      { project: "p1", dates: ["2026-10-12", "2026-02-30"], minutes: 30 },
    ],
    [
      "a day list with a duration over a day",
      "log_time_on_days",
      { project: "p1", dates: ["2026-10-12"], duration: "30h" },
    ],
  ];

  it.each(cases)("%s", async (_name, tool, input) => {
    const s = withMemory();
    const preview = await s.call(tool, { ...input, preview: true });
    const save = await s.call(tool, input);
    expect(preview.isError).toBe(true);
    expect(save.isError).toBe(true);
    expect(preview.text).toBe(save.text);
    expect(s.stored).toHaveLength(0);
  });
});

describe("telling the assistant to confirm first", () => {
  it("says so in the tool descriptions and the log_session_time prompt", async () => {
    const s = setup();
    const tools = (await s.rpc("tools/list")).result.tools as {
      name: string;
      description: string;
      inputSchema: { properties: Record<string, { description?: string }> };
    }[];
    for (const name of ["log_time", "log_time_on_days"]) {
      const t = tools.find((x) => x.name === name);
      expect(t?.description).toContain("preview: true");
      expect(t?.description).toContain("Log these");
      expect(t?.inputSchema.properties.preview.description).toBeTruthy();
    }
    const prompt = await s.rpc("prompts/get", {
      name: "log_session_time",
      arguments: { date: "2026-10-16", duration: "2h", what: "Moved the back end" },
    });
    const text = prompt.result.messages[0].content.text as string;
    expect(text).toContain("preview: true");
    expect(text).toContain("short list");
    expect(text).toContain("(y / edit)");
    expect(text).toContain("Only after I say yes");
  });

  it("keeps the other output schemas as they were", () => {
    expect(Object.keys(OUTPUT_SCHEMAS)).toEqual(expect.arrayContaining(["set_day_totals", "update_entry"]));
    expect(
      OUTPUT_SCHEMAS.set_day_totals.safeParse({ project: "x", created: 1, updated: 0, deleted: 0, skipped: [] })
        .success,
    ).toBe(true);
  });
});
