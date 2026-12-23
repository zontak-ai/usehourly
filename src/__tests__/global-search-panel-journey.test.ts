import type { ReactNode } from "react";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GlobalSearch } from "@/components/global-search";

import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";

/**
 * The search panel when a request behind it fails (issue 1060). It runs on the small stand-in for React's hooks, over a
 * stand-in for the tRPC queries. What a typed word matches is in global-search.test.ts; the real focus and the fit on a
 * phone are in e2e/global-search.spec.ts.
 */

type Procedure = "clients.list" | "entry.search" | "invoice.list";
/** `paused` is a request that waits for a connection: pending, not fetching and not an error. */
type State = "succeeded" | "failed" | "fetching" | "paused";

const api = vi.hoisted(() => ({
  states: {} as Partial<Record<string, string>>,
  rows: {} as Partial<Record<string, unknown[]>>,
  refetched: [] as string[],
}));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/use-toggle-theme", () => ({ useToggleTheme: () => vi.fn() }));
vi.mock("@/components/ui/dialog", () => {
  const passThrough = ({ children }: { children: ReactNode }) => children;
  return {
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
    DialogContent: passThrough,
    DialogDescription: passThrough,
    DialogHeader: passThrough,
    DialogTitle: passThrough,
  };
});
vi.mock("@/lib/trpc", () => {
  const procedure = (name: string) => ({
    useQuery: (_input: unknown, { enabled }: { enabled: boolean }) => {
      const state = enabled ? (api.states[name] ?? "succeeded") : "disabled";
      return {
        data: state === "succeeded" ? (api.rows[name] ?? []) : undefined,
        isSuccess: state === "succeeded",
        isError: state === "failed",
        isFetching: state === "fetching",
        refetch: async () => void api.refetched.push(name),
      };
    },
  });
  return {
    trpc: {
      clients: { list: procedure("clients.list") },
      entry: { search: procedure("entry.search") },
      invoice: { list: procedure("invoice.list") },
    },
  };
});

const TYPING_DELAY_MS = 250;
const ALL_FAILED = "The search didn't work.Try again";
const PART_FAILED = "Part of the search didn't work, so some results may be missing.Try again";

const FOUND: Record<Procedure, { row: unknown; option: string }> = {
  "clients.list": { row: { id: "c1", name: "Acme", projects: [] }, option: "Acme0 projects" },
  "entry.search": {
    row: { id: "e1", date: "2026-10-20", minutes: 90, note: "Logo", project: "Website", client: "Acme" },
    option: "Logo2026-10-20 · 1:30 · Website, Acme",
  },
  "invoice.list": { row: { id: "i1", number: "INV-2026-001", client_name: "Acme" }, option: "INV-2026-001Acme" },
};
const PROCEDURES = Object.keys(FOUND) as Procedure[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", new EventTarget());
  api.states = {};
  api.rows = {};
  api.refetched = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Opens the panel with the requests in these states; one not named succeeds. */
function openPanel(states: Partial<Record<Procedure, State>> = {}) {
  api.states = states;
  const view = mount(GlobalSearch, {});
  window.dispatchEvent(new Event("hourly:open-search"));
  return screen(view);
}

/** Opens the panel, types `text` and waits out the typing delay. */
function search(text: string, states: Partial<Record<Procedure, State>> = {}) {
  const panel = openPanel(states);
  panel.type(text);
  vi.advanceTimersByTime(TYPING_DELAY_MS);
  return panel;
}

const findEverywhere = () => {
  for (const name of PROCEDURES) api.rows[name] = [FOUND[name].row];
};

describe("the search panel when a request fails (issue 1060)", () => {
  it("both server searches fail and nothing else matches: one alert outside the results, not Nothing found", () => {
    const panel = search("acme", { "entry.search": "failed", "invoice.list": "failed" });
    expect(panel.alerts()).toEqual([ALL_FAILED]);
    expect(panel.byRole("listbox")).toEqual([""]);
    expect(panel.text()).not.toContain("Nothing found");
  });

  it.each(PROCEDURES)("only %s fails: the results of the others show, with a line that part failed", (failing) => {
    findEverywhere();
    const panel = search("acme", { [failing]: "failed" });
    expect(panel.byRole("option")).toEqual(PROCEDURES.filter((p) => p !== failing).map((p) => FOUND[p].option));
    expect(panel.alerts()).toEqual([PART_FAILED]);
    expect(panel.byRole("listbox").join("")).not.toContain("didn't work");
  });

  it.each(PROCEDURES)("%s fails and the others find nothing: the search did not work", (failing) => {
    const panel = search("acme", { [failing]: "failed" });
    expect(panel.alerts()).toEqual([ALL_FAILED]);
    expect(panel.text()).not.toContain("Nothing found");
  });

  it.each<{ failing: Procedure[] }>([
    { failing: ["invoice.list"] },
    { failing: ["entry.search", "invoice.list"] },
    { failing: ["clients.list"] },
  ])("Try again asks again only for $failing", ({ failing }) => {
    search("acme", Object.fromEntries(failing.map((p) => [p, "failed"]))).press("Try again");
    expect(api.refetched).toEqual(failing);
  });

  it.each(PROCEDURES)("%s paused without a connection is not Nothing found", (paused) => {
    const panel = search("acme", { [paused]: "paused" });
    expect(panel.alerts()).toEqual([ALL_FAILED]);
    expect(panel.text()).not.toContain("Nothing found");
  });
});

describe("the search panel while it searches and when nothing fails (issue 1060)", () => {
  it("says Searching during the typing delay, then that nothing was found", () => {
    const panel = openPanel();
    panel.type("acme");
    vi.advanceTimersByTime(TYPING_DELAY_MS - 1);
    expect(panel.byRole("listbox")).toEqual(["Searching…"]);
    expect(panel.alerts()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(panel.byRole("listbox")).toEqual(["Nothing found for “acme”."]);
    expect(panel.alerts()).toEqual([]);
  });

  it.each(PROCEDURES)("says Searching while %s is fetching, also when another request failed", (fetching) => {
    const others = PROCEDURES.filter((p) => p !== fetching).map((p) => [p, "failed"]);
    const panel = search("acme", { ...Object.fromEntries(others), [fetching]: "fetching" });
    expect(panel.byRole("listbox")).toEqual(["Searching…"]);
    expect(panel.alerts()).toEqual([]);
  });

  it("one character needs only the clients", () => {
    expect(search("7").byRole("listbox")).toEqual(["Nothing found for “7”."]);
    expect(search("7", { "clients.list": "failed" }).alerts()).toEqual([ALL_FAILED]);
  });

  it("an empty box lists the pages without an alert, also when the clients failed", () => {
    const panel = openPanel({ "clients.list": "failed" });
    expect(panel.byRole("option")).toEqual(expect.arrayContaining(["Inbox", "Time", "Invoices", "Clients", "Totals"]));
    expect(panel.alerts()).toEqual([]);
  });
});
