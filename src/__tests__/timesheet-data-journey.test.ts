import { createElement } from "react";

// A real parser, never a regex on HTML (CodeQL js/incomplete-multi-character-sanitization).
import { parse } from "next/dist/compiled/node-html-parser";

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SharedTimesheetPage from "@/app/(main)/timesheet/[token]/page";
import { ShareTimesheet } from "@/components/share-timesheet";
import { WRITES_PER_ANON_IP } from "@/lib/request-limits";
import type { ShareSnapshot } from "@/lib/timesheet-share";
import { createContext } from "@/server/context";
import { approveTimesheetData, readTimesheetData } from "@/server/timesheet-data";

import { nowS, range, type Share, seedShare, world } from "./helpers/timesheet-share-world";

/**
 * A client's agent opens a sign-off link as data and approves it (issue 879). The answers are driven as the API route
 * drives them; which requests reach that route is in proxy-matcher.test.ts, and the running app in
 * e2e/timesheet-data.spec.ts. The page's own journeys are in timesheet-share-journey.test.ts.
 */

const browser = vi.hoisted(() => ({ prisma: {} as unknown, shares: [] as unknown[] }));
vi.mock("@/lib/prisma", () => ({ getPrisma: async () => browser.prisma }));
// next-auth does not load under vitest; every client here is signed out.
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
// The real form is a client component with hooks; the page only has to place it.
vi.mock("@/app/(main)/timesheet/[token]/_components/approve-form", () => ({ ApproveForm: () => null }));
vi.mock("@/lib/trpc", () => {
  const mutation = { useMutation: () => ({ isPending: false }) };
  return {
    trpc: {
      useUtils: () => ({}),
      clients: { list: { useQuery: () => ({ data: [] }) } },
      timesheetShare: { create: mutation, revoke: mutation, list: { useQuery: () => ({ data: browser.shares }) } },
    },
  };
});

type World = ReturnType<typeof world>;

const TOKEN = "t".repeat(43);
const UNAVAILABLE = { error: "This link isn't available any more." };
const NOW = new Date("2026-10-20T12:00:00Z");
const IP = "198.51.100.9";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const read = (w: World, token = TOKEN) => readTimesheetData(w.prisma as never, token);

const post = (body: unknown, ip = IP) =>
  new Request("https://usehourly.app/api/timesheet/x", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const send = (w: World, body: unknown, { token = TOKEN, ip = IP } = {}) =>
  approveTimesheetData(post(body, ip), token, () => w.contextFor(null, { ip }));

/** A world with the shared week stored under a new link. */
async function shared() {
  const w = world();
  const { token } = await w.as("u1").timesheetShare.create({ ...range });
  return { w, token };
}

async function pageWords(w: World, token: string) {
  browser.prisma = w.prisma;
  return parse(renderToStaticMarkup(await SharedTimesheetPage({ params: Promise.resolve({ token }) }))).text;
}

const LONG_DAYS = Array.from({ length: 15 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
const longSheet = (dayCount: number, bill: ShareSnapshot["bill"] = null): ShareSnapshot => {
  const days = LONG_DAYS.slice(0, dayCount);
  return {
    version: 1,
    owner: "Ada",
    title: "Acme",
    from: "2026-10-01",
    to: "2026-10-31",
    days,
    rows: [{ client: "Acme", project: "Website", minutes: days.map(() => 60), total: days.length * 60 }],
    dayTotals: days.map(() => 60),
    total: days.length * 60,
    notes: null,
    bill,
  };
};
const seedSheet = async (sheet: ShareSnapshot) => {
  const w = world();
  await seedShare(w, TOKEN, { snapshot: JSON.stringify(sheet) });
  return w;
};

describe("a client's agent reads the link as data", () => {
  it("gets exactly what the page shows, and nothing more", async () => {
    const { w, token } = await shared();
    const res = await read(w, token);
    expect(res.status).toBe(200);
    expect(Object.fromEntries(res.headers)).toEqual({
      "cache-control": "no-store",
      "content-type": "application/json",
      vary: "accept",
      "x-robots-tag": "noindex, nofollow",
    });
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      owner: "Ada Makes Sites",
      title: "All clients · Oct 12 – Oct 18, 2026 · 7 days",
      days: ["2026-10-12", "2026-10-13", "2026-10-14"],
      rows: [
        { client: "Acme", project: "App", minutes: [0, 60, 0], total: 60 },
        { client: "Acme", project: "Website", minutes: [120, 90, 0], total: 210 },
        { client: "Beta", project: "Docs", minutes: [0, 0, 45], total: 45 },
      ],
      dayTotals: [120, 150, 45],
      total: 315,
      notes: [
        { date: "2026-10-12", client: "Acme", project: "Website", minutes: 120, note: "Built the header" },
        { date: "2026-10-13", client: "Acme", project: "App", minutes: 60, note: "Login screen" },
        { date: "2026-10-14", client: "Beta", project: "Docs", minutes: 45, note: "Wrote the README" },
      ],
      bill: null,
      approval: null,
      worksUntil: "2026-11-19",
      units: "All times are whole minutes.",
      howToApprove: expect.stringContaining('{"onBehalfOf": "<name of the person you act for>", "note": "<optional>"}'),
    });
    expect(text).not.toMatch(/rate|amount|currency|cents|version|period/i);
    for (const hidden of [token, "u1", w.shares[0].token_hash]) expect(text).not.toContain(hidden);
  });

  it("gets the bill the page shows when the freelancer chose to show amounts, and what its numbers mean", async () => {
    const bill = {
      currency: "EUR",
      lines: [{ project: "Website", minutes: 60, rateCents: 10000, amountCents: 10000 }],
      totalMinutes: 60,
      totalCents: 10000,
    };
    const w = await seedSheet(longSheet(1, bill));
    const data = (await (await read(w)).json()) as { bill: unknown; units: string };
    expect(data.bill).toEqual(bill);
    expect(data.units).toContain("whole cents");
    expect(await pageWords(w, TOKEN)).toContain("€100.00/h");
  });

  it("gets each project's days for 14 worked days, and only the totals for 15, as on the page", async () => {
    const rowsFor = async (days: number) => {
      const w = await seedSheet(longSheet(days));
      const data = (await (await read(w)).json()) as { rows: object[]; dayTotals: number[]; notes: unknown };
      expect(data.dayTotals).toHaveLength(days);
      expect(data.notes).toEqual([]);
      return data.rows;
    };
    expect(await rowsFor(14)).toEqual([
      { client: "Acme", project: "Website", minutes: Array(14).fill(60), total: 840 },
    ]);
    expect(await rowsFor(15)).toEqual([{ client: "Acme", project: "Website", total: 900 }]);
  });

  it("is told on the page how to get the data form", async () => {
    const { w, token } = await shared();
    expect(await pageWords(w, token)).toContain(
      "An AI agent can read and approve this too: request this address with Accept: application/json.",
    );
  });
});

describe("a client's agent approves", () => {
  it("records it once, as given by an agent on behalf of the person", async () => {
    const { w, token } = await shared();
    const res = await send(w, { onBehalfOf: "  Kirk Smith ", note: " Looks right " }, { token });
    expect(res.status).toBe(200);
    const approval = { by: "agent", name: "Kirk Smith", note: "Looks right", on: "2026-10-20" };
    expect(await res.json()).toEqual({ approved: true, approval });
    const stored = {
      approved_name: "Kirk Smith",
      approved_note: "Looks right",
      approved_at: nowS(),
      approved_by_agent: true,
    };
    expect(w.shares[0]).toMatchObject(stored);
    expect(await (await read(w, token)).json()).toMatchObject({ approval, howToApprove: null });

    const again = await send(w, { onBehalfOf: "Someone Else" }, { token });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "This timesheet has already been approved." });
    expect(w.shares[0]).toMatchObject(stored);
    expect(w.sent).toHaveLength(1);
  });

  it("lets only one of two approvals win when both read the link as waiting", async () => {
    const { w, token } = await shared();
    const waiting = { ...w.shares[0] };
    w.prisma.timesheetShare.findUnique.mockResolvedValue(waiting);
    const results = await Promise.all([
      send(w, { onBehalfOf: "First" }, { token }),
      send(w, { onBehalfOf: "Second" }, { token }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results[0].status === 200 ? "First" : "Second";
    expect(w.shares[0].approved_name).toBe(winner);
  });

  it.each([
    { byAgent: true, shown: "Approved by an agent on behalf of Kirk", subject: "An agent on behalf of Kirk approved" },
    { byAgent: false, shown: "Approved by Kirk", subject: "Kirk approved" },
  ])("the page, the freelancer's list and the email tell who approved (by an agent: $byAgent)", async (c) => {
    const { w, token } = await shared();
    if (c.byAgent) await send(w, { onBehalfOf: "Kirk" }, { token });
    else await w.as(null).timesheetShare.approve({ token, name: "Kirk" });

    expect(w.shares[0].approved_by_agent).toBe(c.byAgent);
    expect(await (await read(w, token)).json()).toMatchObject({
      approval: { by: c.byAgent ? "agent" : "person", name: "Kirk", note: null, on: "2026-10-20" },
    });
    expect(await pageWords(w, token)).toContain(`${c.shown} on October 20, 2026`);
    browser.shares = await w.as("u1").timesheetShare.list();
    const panel = createElement(ShareTimesheet, { onClose: vi.fn(), defaultFrom: range.from, defaultTo: range.to });
    const lines = parse(renderToStaticMarkup(panel)).querySelectorAll("p");
    expect(lines.map((line) => line.text)).toContain(c.shown);
    expect(w.sent[0].subject).toBe(`${c.subject} your timesheet`);
  });
});

describe("a link that does not work", () => {
  const approved = { approved_at: NOW.getTime() / 1000 - 60, approved_name: "Kirk" };
  const off = { revoked_at: NOW.getTime() / 1000 - 30 };
  const expired = { expires_at: NOW.getTime() / 1000 };
  const closed: [string, Partial<Share>][] = [
    ["expired", expired],
    ["turned off", off],
    ["approved, then turned off", { ...approved, ...off }],
    ["approved, then expired", { ...approved, ...expired }],
  ];

  it.each([
    ["unknown", "x".repeat(43)],
    ["too short", "short"],
    ["too long", "z".repeat(101)],
  ])("answers 404 with the same body to a read and an approval: %s", async (_name, token) => {
    const w = await seedSheet(longSheet(1));
    for (const res of [await read(w, token), await send(w, { onBehalfOf: "Kirk" }, { token })]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(UNAVAILABLE);
    }
  });

  it.each(closed)("answers the same in both forms: %s", async (_name, state) => {
    const w = world();
    const row = await seedShare(w, TOKEN, { snapshot: JSON.stringify(longSheet(1)), ...state });
    const before = { ...row };
    for (const res of [await read(w), await send(w, { onBehalfOf: "Someone" })]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual(UNAVAILABLE);
    }
    await expect(w.as(null).timesheetShare.approve({ token: TOKEN, name: "Someone" })).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: UNAVAILABLE.error,
    });
    expect(await pageWords(w, TOKEN)).toContain("This link isn't available any more");
    expect(row).toEqual(before);
  });

  it("answers 404 to a read when the stored sheet cannot be read, as the page does", async () => {
    const w = world();
    await seedShare(w, TOKEN, { snapshot: '{"version":2}' });
    expect((await read(w)).status).toBe(404);
  });
});

describe("the limits are the page's own", () => {
  it("counts tries on one link through the page and as data together, and stops at 5", async () => {
    const { w, token } = await shared();
    await w.as(null, { ip: "198.51.100.1" }).timesheetShare.approve({ token, name: "Kirk" });
    const tryPage = (ip: string) => w.as(null, { ip }).timesheetShare.approve({ token, name: "Kirk" });
    await expect(tryPage("198.51.100.2")).rejects.toMatchObject({ code: "CONFLICT" });
    for (const ip of ["198.51.100.3", "198.51.100.4", "198.51.100.5"]) {
      expect((await send(w, { onBehalfOf: "Kirk" }, { token, ip })).status).toBe(409);
    }
    const res = await send(w, { onBehalfOf: "Kirk" }, { token, ip: "198.51.100.6" });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Too many tries on this link. Please try again later." });
    await expect(tryPage("198.51.100.7")).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
  });

  it("counts tries from one connection through the page and as data together, and stops at 20", async () => {
    const w = world();
    const unknown = "x".repeat(43);
    for (let i = 0; i < 10; i++) {
      await expect(
        w.as(null, { ip: IP }).timesheetShare.approve({ token: unknown, name: "Kirk" }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect((await send(w, { onBehalfOf: "Kirk" }, { token: unknown })).status).toBe(404);
    }
    const res = await send(w, { onBehalfOf: "Kirk" }, { token: unknown });
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toMatch(/^Too many tries\. Please wait /);
  });

  it("applies the general limit on writes to an approval sent as data", async () => {
    const { w, token } = await shared();
    browser.prisma = w.prisma;
    const approve = () => {
      const req = post({ onBehalfOf: "Kirk" });
      return approveTimesheetData(req, token, () => createContext(req));
    };
    for (let i = 0; i < WRITES_PER_ANON_IP.limit; i++) await createContext(post({}));
    const res = await approve();
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toMatch(/going a little fast/);
    expect(w.shares[0].approved_at).toBeNull();

    vi.setSystemTime(NOW.getTime() + 61_000);
    expect((await approve()).status).toBe(200);
  });
});

describe("a body or a server that is not right", () => {
  it.each([
    ["not JSON", "approve please", 400, /^body: /],
    ["not an object", "[]", 400, /^body: /],
    ["no name", { note: "ok" }, 400, /^onBehalfOf: /],
    ["a blank name", { onBehalfOf: "  " }, 400, /^onBehalfOf: /],
    ["a name over 80 characters", { onBehalfOf: "K".repeat(81) }, 400, /^onBehalfOf: /],
    ["a note over 500 characters", { onBehalfOf: "Kirk", note: "n".repeat(501) }, 400, /^note: /],
    ["over 16 KB", { onBehalfOf: "Kirk", pad: "é".repeat(8 * 1024) }, 413, /too large/],
  ])("refuses a body that is %s and stores nothing", async (_name, body, status, error) => {
    const { w, token } = await shared();
    const res = await send(w, body, { token });
    expect(res.status).toBe(status);
    expect(((await res.json()) as { error: string }).error).toMatch(error);
    expect(w.shares[0]).toMatchObject({ approved_at: null, approved_name: null, approved_by_agent: false });
  });

  it("answers 500 in plain words for an unexpected error, and logs it without the token", async () => {
    const { w, token } = await shared();
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    w.prisma.timesheetShare.findUnique.mockRejectedValue(new Error("the database is down"));
    for (const res of [await read(w, token), await send(w, { onBehalfOf: "Kirk" }, { token })]) {
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Something went wrong. Please try again." });
    }
    const lines = log.mock.calls.map(([line]) => String(line));
    expect(lines.map((line) => JSON.parse(line))).toMatchObject([
      { event: "timesheet_data_failed", operation: "read", error: { message: "the database is down" } },
      { event: "timesheet_data_failed", operation: "approve", error: { message: "the database is down" } },
    ]);
    expect(lines.join()).not.toContain(token);
  });
});
