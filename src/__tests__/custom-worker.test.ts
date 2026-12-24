import { prepareFlightRouterStateForRequest } from "next/dist/client/flight-data-helpers";
import { parseAndValidateFlightRouterState } from "next/dist/server/app-render/parse-and-validate-flight-router-state";

import { beforeEach, describe, expect, it, vi } from "vitest";

import worker from "../../custom-worker";
import openNext from "./helpers/open-next-worker";

const env = { AUTH_URL: "https://usehourly.app" };
const ctx = { waitUntil: vi.fn() };

const BROKEN = ["/_next/image?url=%2F%25&w=640&q=75", "/api/trpc/%", "/help/%E0%A4%A"];
const VALID = ["/_next/image?url=%2Ficons%2Ficon-192.png&w=640&q=75", "/api/health", "/help/faq"];

describe("The Worker refuses an address with a broken percent escape before OpenNext runs", () => {
  beforeEach(() => {
    openNext.fetch.mockReset();
  });

  it.each(BROKEN)("#1092: %s answers 400, not a server error", async (address) => {
    openNext.fetch.mockResolvedValue(new Response("from OpenNext"));

    const response = await worker.fetch(new Request(`https://usehourly.app${address}`), env, ctx);

    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Bad request");
    expect(openNext.fetch).not.toHaveBeenCalled();
  });

  it.each(VALID)("passes %s to OpenNext and returns its answer unchanged", async (address) => {
    const answer = new Response("from OpenNext");
    openNext.fetch.mockResolvedValue(answer);
    const request = new Request(`https://usehourly.app${address}`);

    expect(await worker.fetch(request, env, ctx)).toBe(answer);

    expect(openNext.fetch).toHaveBeenCalledTimes(1);
    const [passedRequest, passedEnv, passedCtx] = openNext.fetch.mock.calls[0] ?? [];
    expect(passedRequest).toBe(request);
    expect(passedEnv).toBe(env);
    expect(passedCtx).toBe(ctx);
  });
});

/** A router state with this many levels inside each other. */
const nested = (levels: number) => `${'["",{"":'.repeat(levels)}["",{}]${"}]".repeat(levels)}`;

const UNREADABLE: [name: string, header: string][] = [
  ["x", "x"],
  ["a lone percent sign", "%"],
  ["a broken percent escape", "%E0%A4%A"],
  ["an object", "{}"],
  ["an empty array", "[]"],
  ["a JSON string", '"text"'],
  ["an empty header", ""],
  ["a nested state of the wrong shape", '["",{"children":{}}]'],
  ["a wrong state under a __proto__ key", '["",{"__proto__":{}}]'],
  ["an unknown param type", '["",{"children":[["id","abc","zz",null],{}]}]'],
  ["an item too many", '["",{},null,null,1,"a","b"]'],
  ["more than 40,000 characters", JSON.stringify(["a".repeat(40_000), {}])],
  ["very deep nesting under the length limit", nested(3900)],
];

// Made by the function the browser itself uses, so a Next.js upgrade that changes the header shows here.
const READABLE: [name: string, header: string][] = [
  [
    "a plain nested page",
    prepareFlightRouterStateForRequest(["", { children: ["dashboard", { children: ["__PAGE__", {}] }] }]),
  ],
  [
    "a dynamic segment",
    prepareFlightRouterStateForRequest([
      "",
      { children: ["timesheet", { children: [["id", "abc", "d", null], { children: ["__PAGE__", {}] }] }] },
    ]),
  ],
  ["a refetch marker", prepareFlightRouterStateForRequest(["", { children: ["help", {}, null, "refetch"] }])],
  [
    "prefetch hints",
    prepareFlightRouterStateForRequest(["", { children: ["help", {}, null, null, 4] }, null, null, 16]),
  ],
];

function nextCanRead(header: string): boolean {
  try {
    parseAndValidateFlightRouterState(header);
    return true;
  } catch {
    return false;
  }
}

const pageRequest = (headers: Record<string, string>) =>
  new Request("https://usehourly.app/help", { headers: { RSC: "1", ...headers } });

describe("The Worker refuses an unreadable Next-Router-State-Tree header before OpenNext runs", () => {
  beforeEach(() => {
    openNext.fetch.mockReset();
  });

  async function expectRefused(header: string) {
    openNext.fetch.mockResolvedValue(new Response("from OpenNext"));

    const response = await worker.fetch(pageRequest({ "Next-Router-State-Tree": header }), env, ctx);

    expect(response.status).toBe(400);
    expect(await response.text()).toBe("Bad request");
    expect(openNext.fetch).not.toHaveBeenCalled();
  }

  async function expectPassedOn(request: Request) {
    const answer = new Response("from OpenNext");
    openNext.fetch.mockResolvedValue(answer);

    expect(await worker.fetch(request, env, ctx)).toBe(answer);

    expect(openNext.fetch).toHaveBeenCalledTimes(1);
    expect(openNext.fetch.mock.calls[0]?.[0]).toBe(request);
  }

  it.each(UNREADABLE)("#1166: %s answers 400, and Next.js refuses it too", async (_name, header) => {
    await expectRefused(header);
    expect(nextCanRead(header)).toBe(false);
  });

  it("#1166: nesting far beyond any page answers 400, also where Next.js might still read it", async () => {
    await expectRefused(nested(500));
  });

  it.each(READABLE)("passes %s to OpenNext, and Next.js reads it too", async (_name, header) => {
    await expectPassedOn(pageRequest({ "Next-Router-State-Tree": header }));
    expect(nextCanRead(header)).toBe(true);
  });

  it("passes a request without the header to OpenNext", async () => {
    await expectPassedOn(pageRequest({}));
  });
});
