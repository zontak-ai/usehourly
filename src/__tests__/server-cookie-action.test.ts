import { beforeEach, describe, expect, it, vi } from "vitest";

import { setValueToCookie } from "@/server/server-actions";

// The font list pulls in next/font, which only loads inside Next: cookie names do not depend on it.
vi.mock("@/lib/fonts/registry", () => ({ fontKeys: ["system"], fontOptions: [] }));

const set = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));

describe("the browser saving a cookie through the server action", () => {
  beforeEach(() => {
    set.mockClear();
  });

  it("saves a preference cookie for the whole site for 7 days", async () => {
    await setValueToCookie("theme_mode", "dark");

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith("theme_mode", "dark", { path: "/", maxAge: 604800 });
  });

  it.each(["authjs.session-token", "__Secure-authjs.session-token"])(
    "refuses to overwrite the sign-in cookie %s",
    async (name) => {
      await expect(setValueToCookie(name, "x")).rejects.toThrow("not a preference cookie");

      expect(set).not.toHaveBeenCalled();
    },
  );

  it("offers no action that reads a cookie by name", async () => {
    const actions = await import("@/server/server-actions");

    expect("getValueFromCookie" in actions).toBe(false);
  });
});
