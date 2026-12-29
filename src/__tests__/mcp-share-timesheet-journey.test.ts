import { describe, expect, it, vi } from "vitest";

import { OUTPUT_SCHEMAS } from "@/server/mcp/output-schemas";

import { outputChecked, setup, week, withWeek } from "./helpers/mcp-world";

// The sign-off tools, with sign-off switched on (sign-off-hidden-journey checks they are gone when it is off). Tools are registered once when the module loads, so the switch has to be on before the import: a hoisted mock.
vi.mock("@/lib/features", async (orig) => (await import("./helpers/feature-switch")).withFeatures(orig, ["signOff"]));

type World = Awaited<ReturnType<typeof withWeek>>;
type LoggedRow = { project: { client: { id: string } } };

/**
 * The week, with the read an invoice would make (entries not on an invoice yet) answering Acme's rows with their
 * project's rate, as the database would. Every other read still gets the whole week, Globex included.
 */
async function withWeekBilledToAcme(): Promise<World> {
  const s = await withWeek();
  const logged = (await s.prisma.timeEntry.findMany()) as LoggedRow[];
  const billable = logged
    .filter((row) => row.project.client.id === "c1")
    .map((row) => ({
      ...row,
      project: { id: "p1", name: "Website", client_id: "c1", hourly_rate: 10000, billable: true },
    }));
  s.prisma.timeEntry.findMany.mockImplementation((async (query?: { where?: { invoice_id?: null } }) =>
    query?.where?.invoice_id === null ? billable : logged) as never);
  s.prisma.timeEntry.findMany.mockClear();
  return s;
}

/** The snapshot the link froze, as stored. */
const storedSnapshot = (s: World) =>
  JSON.parse(s.prisma.timesheetShare.create.mock.calls[0][0].data.snapshot as string) as { bill: unknown };

describe("an assistant shares a timesheet for sign-off", () => {
  it("is offered, with honest hints and an output schema", async () => {
    const { tools } = (await setup().rpc("tools/list")).result as {
      tools: { name: string; annotations: Record<string, boolean> }[];
    };
    const names = tools.map((t) => t.name);
    expect(names).toContain("share_timesheet");
    expect(Object.keys(OUTPUT_SCHEMAS).sort()).toEqual([...names].sort());
    const share = tools.find((t) => t.name === "share_timesheet");
    expect(share?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  it("creates a private link for a client: the token is returned once and only its hash is stored", async () => {
    const s = await withWeek();
    const r = await s.call("share_timesheet", { ...week, client: "Acme", include_notes: false, expires_in_days: 7 });
    expect(r.isError).toBe(false);
    expect(outputChecked.has("share_timesheet")).toBe(true); // `call` matched it against OUTPUT_SCHEMAS
    const data = r.data as { url: string; includes_notes: boolean; expires_in_days: number };
    expect(data.url).toMatch(/\/timesheet\/[A-Za-z0-9_-]{20,}$/);
    expect(data).toMatchObject({ includes_notes: false, includes_amounts: false, expires_in_days: 7 });
    const token = data.url.split("/").pop() ?? "";
    const stored = s.prisma.timesheetShare.create.mock.calls[0][0].data as {
      token_hash: string;
      user_id: string;
      snapshot: string;
    };
    expect(stored.user_id).toBe("u1");
    expect(stored.token_hash).not.toBe(token); // only a hash is kept
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(stored.snapshot).not.toContain("review"); // notes left out when asked
    expect(s.prisma.timeEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ user_id: "u1", project: { client_id: "c1" } }), // Acme only
      }),
    );
  });

  it("is refused for a read-only token, for a bad lifetime, and when there is nothing to share", async () => {
    const ro = await withWeek("read");
    const refused = await ro.call("share_timesheet", week);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("read-only");
    expect(ro.prisma.timesheetShare.create).not.toHaveBeenCalled();

    const s = await withWeek();
    expect((await s.call("share_timesheet", { ...week, expires_in_days: 10 })).isError).toBe(true);
    s.prisma.timeEntry.findMany.mockResolvedValue([]);
    const empty = await s.call("share_timesheet", week);
    expect(empty.isError).toBe(true);
    expect(empty.text).toContain("no approved time");
    expect(empty.text).not.toContain("no logged time");
    expect(s.prisma.timesheetShare.create).not.toHaveBeenCalled();
  });

  it("says in its input schema that include_amounts shows the client money and needs a client", async () => {
    const { tools } = (await setup().rpc("tools/list")).result as {
      tools: { name: string; inputSchema: { properties: Record<string, { type: string; description: string }> } }[];
    };
    const amounts = tools.find((t) => t.name === "share_timesheet")?.inputSchema.properties.include_amounts;
    expect(amounts?.type).toBe("boolean");
    expect(amounts?.description).toMatch(/rate/i);
    expect(amounts?.description).toMatch(/total/i);
    expect(amounts?.description).toMatch(/client/i);
  });

  it("freezes the client's bill into the link when include_amounts is on", async () => {
    const s = await withWeekBilledToAcme();
    const r = await s.call("share_timesheet", { ...week, client: "Acme", include_amounts: true });
    expect(r.isError).toBe(false);
    expect(outputChecked.has("share_timesheet")).toBe(true);
    expect(r.data).toMatchObject({ includes_amounts: true });
    expect(storedSnapshot(s).bill).toEqual({
      currency: "USD",
      lines: [{ project: "Website", minutes: 150, rateCents: 10000, amountCents: 25000 }],
      totalMinutes: 150,
      totalCents: 25000,
    });
  });

  it("refuses include_amounts without a client and stores nothing", async () => {
    const s = await withWeekBilledToAcme();
    const refused = await s.call("share_timesheet", { ...week, include_amounts: true });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("Amounts can only be shown on a link for one client. Choose a client.");
    expect(s.prisma.timesheetShare.create).not.toHaveBeenCalled();
  });

  it("keeps the link to hours only when include_amounts is left out", async () => {
    const s = await withWeekBilledToAcme();
    const r = await s.call("share_timesheet", { ...week, client: "Acme" });
    expect(r.isError).toBe(false);
    expect(r.data).toMatchObject({ includes_amounts: false });
    expect(storedSnapshot(s).bill).toBeNull();
    const raw = s.prisma.timesheetShare.create.mock.calls[0][0].data.snapshot as string;
    expect(raw).not.toMatch(/rate|amount|cents|currency/i);
  });

  it("offers a prompt that walks through building a client's timesheet and asks before sharing", async () => {
    const s = setup();
    const r = await s.rpc("prompts/get", {
      name: "client_timesheet",
      arguments: { client: "Acme", from: week.from, to: week.to },
    });
    const text = JSON.stringify(r.result);
    expect(text).toContain("get_timesheet");
    expect(text).toContain("share_timesheet");
    expect(text).toMatch(/confirm/i);
    expect(text).toContain("work descriptions");
    expect(text).toContain("how long the link should work");
    expect(text).toContain("whether the link shows amounts");
    expect(text).toContain("the default is hours only");
    expect(text).toContain("include_amounts");
    const { prompts } = (await s.rpc("prompts/list")).result as { prompts: { name: string; description: string }[] };
    expect(prompts.find((p) => p.name === "client_timesheet")?.description).toContain("sign-off");
  });
});

describe("an assistant lists the shared timesheets", () => {
  const DAY_S = 86_400;
  const made = new Date("2026-10-12T09:00:00.000Z");
  const madeS = made.getTime() / 1000;
  const link = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    title: `Acme · ${id}`,
    period_from: week.from,
    period_to: week.to,
    token_prefix: "SECRET",
    created_at: made,
    expires_at: Math.floor(Date.now() / 1000) + 30 * DAY_S,
    revoked_at: null,
    approved_name: null,
    approved_at: null,
    approved_by_agent: false,
    ...over,
  });

  it("tells a waiting link, a person's approval and an agent's apart, also with a read-only token", async () => {
    const s = await withWeek("read");
    s.prisma.timesheetShare.findMany.mockResolvedValue([
      link("waiting"),
      link("person", { approved_name: "Ann", approved_at: madeS + DAY_S }),
      link("agent", { approved_name: "Kirk", approved_at: madeS + 2 * DAY_S, approved_by_agent: true }),
    ]);

    const r = await s.call("list_shared_timesheets");

    expect(r.isError).toBe(false);
    expect(outputChecked.has("list_shared_timesheets")).toBe(true);
    const { links } = r.data as { links: Record<string, unknown>[] };
    expect(links[0]).toEqual({
      id: "waiting",
      title: "Acme · waiting",
      from: week.from,
      to: week.to,
      status: "waiting",
      made_at: "2026-10-12T09:00:00.000Z",
      expires_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
      approved_by: null,
      approved_name: null,
      approved_at: null,
    });
    expect(links.slice(1).map((l) => [l.status, l.approved_by, l.approved_name, l.approved_at])).toEqual([
      ["approved", "person", "Ann", "2026-10-13T09:00:00.000Z"],
      ["approved", "agent", "Kirk", "2026-10-14T09:00:00.000Z"],
    ]);
    expect(r.text).not.toContain("SECRET");
    expect(s.prisma.timesheetShare.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { user_id: "u1" }, take: 50 }),
    );
  });
});
