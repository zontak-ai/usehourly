import { describe, expect, it, vi } from "vitest";

import { handleSignedTurnOff, oneClickUnsubscribeHeaders, refuseGet } from "@/lib/one-click-off";

function post(query: string, form?: Record<string, string>) {
  const body = form ? new URLSearchParams(form) : undefined;
  return new Request(`https://app.example/api/off?${query}`, { method: "POST", body });
}

function setup(valid: boolean) {
  const turnOff = vi.fn(async (_value: string) => undefined);
  const verify = vi.fn(async () => valid);
  return { turnOff, options: { param: "u" as const, verify, turnOff, donePath: "/x/off" } };
}

describe("handleSignedTurnOff", () => {
  it("answers 400 with the error body and turns nothing off for a bad token", async () => {
    const { turnOff, options } = setup(false);
    const res = await handleSignedTurnOff(post("u=abc&t=bad"), options);
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ error: "This link isn't valid." });
    expect(turnOff).not.toHaveBeenCalled();
  });

  it("answers 200 { ok: true } for a one-click post and turns off once with the param value", async () => {
    const { turnOff, options } = setup(true);
    const res = await handleSignedTurnOff(post("u=abc&t=good"), options);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(turnOff).toHaveBeenCalledTimes(1);
    expect(turnOff).toHaveBeenCalledWith("abc");
  });

  it("answers 303 to the done page when the form has page", async () => {
    const { turnOff, options } = setup(true);
    const res = await handleSignedTurnOff(post("u=abc&t=good", { page: "1" }), options);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://app.example/x/off?done=1");
    expect(turnOff).toHaveBeenCalledWith("abc");
  });
});

describe("refuseGet and headers", () => {
  it("refuseGet answers 405 with allow: POST", () => {
    const res = refuseGet();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("builds the exact header pair", () => {
    expect(oneClickUnsubscribeHeaders("https://x/y")).toEqual({
      "List-Unsubscribe": "<https://x/y>",
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });
});
