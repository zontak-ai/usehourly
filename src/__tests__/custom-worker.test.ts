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
