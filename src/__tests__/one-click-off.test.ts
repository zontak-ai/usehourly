import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AgentDigestOffPage from "@/app/(main)/agent-digest/off/page";
import ReminderOffPage from "@/app/(main)/reminders/off/page";
import StopEmailsPage from "@/app/(main)/stop-emails/page";
import { handleSignedTurnOff, oneClickUnsubscribeHeaders, refuseGet } from "@/lib/one-click-off";
import { agentDigestOffToken, stopEmailToken, unsubscribeToken } from "@/lib/reminder-token";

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

describe("the turn-off pages (#1086)", () => {
  const SECRET = "invented-test-value";
  type Query = { value?: string | string[]; t?: string | string[]; done?: string | string[] };
  const pages = [
    {
      name: "stop-emails",
      render: ({ value, ...rest }: Query) => StopEmailsPage({ searchParams: Promise.resolve({ e: value, ...rest }) }),
      makeToken: stopEmailToken,
      action: "/api/stop-emails?e=",
      invalid: "<p>This link isn’t valid.</p>",
    },
    {
      name: "reminders/off",
      render: ({ value, ...rest }: Query) => ReminderOffPage({ searchParams: Promise.resolve({ u: value, ...rest }) }),
      makeToken: unsubscribeToken,
      action: "/api/reminders/off?u=",
      invalid: "<p>This link isn’t valid. You can turn the reminder off under Account in UseHourly.</p>",
    },
    {
      name: "agent-digest/off",
      render: ({ value, ...rest }: Query) =>
        AgentDigestOffPage({ searchParams: Promise.resolve({ u: value, ...rest }) }),
      makeToken: agentDigestOffToken,
      action: "/api/agent-digest/off?u=",
      invalid: "<p>This link isn’t valid. You can turn the evening email off under Account in UseHourly.</p>",
    },
  ];

  // With an empty secret the token check returns early, before it reads the query values.
  beforeEach(() => vi.stubEnv("AUTH_SECRET", SECRET));
  afterEach(() => vi.unstubAllEnvs());

  describe.each(pages)("$name", ({ render, makeToken, action, invalid }) => {
    async function expectInvalid(query: Query) {
      const html = renderToStaticMarkup(await render(query));
      expect(html).toContain(invalid);
      expect(html).not.toContain("<form");
      expect(html).not.toContain("Done.");
    }

    it("shows the invalid-link text for a wrong token", () => expectInvalid({ value: "a", t: "x" }));

    it("treats a repeated e or u as missing", () => expectInvalid({ value: ["a", "b"], t: "x" }));

    it("treats a repeated t as missing, also with as many items as a token has characters", async () => {
      await expectInvalid({ value: "a", t: ["x", "y"] });
      const token = await makeToken(SECRET, "a");
      await expectInvalid({ value: "a", t: Array<string>(token.length).fill("x") });
    });

    it("treats a repeated done as missing and still shows Done for a single one", async () => {
      await expectInvalid({ done: ["1", "1"] });
      expect(renderToStaticMarkup(await render({ done: "1" }))).toContain("<p>Done. ");
    });

    it("shows the form with its signed address for a valid link", async () => {
      const token = await makeToken(SECRET, "ann@example.com");
      const html = renderToStaticMarkup(await render({ value: "ann@example.com", t: token }));
      expect(html).toContain(`<form action="${action}ann%40example.com&amp;t=${token}" method="post">`);
      expect(html).not.toContain(invalid);
    });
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
