import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import TimeZonePage from "@/app/(main)/tools/time-zone/page";
import sitemap from "@/app/sitemap";
import { accessDecision } from "@/lib/route-access";

async function shown(search: { zone?: string }) {
  const html = renderToStaticMarkup(await TimeZonePage({ searchParams: Promise.resolve(search) }));
  const [zone, time, offset] = [...html.matchAll(/<dd[^>]*>(.*?)<\/dd>/g)].map((match) => match[1]);
  return { zone, time, offset };
}

const WINTER = new Date("2026-01-15T12:00:00Z");
const SUMMER = new Date("2026-07-15T12:00:00Z");

describe("the time in another time zone", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(WINTER);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows UTC until a zone is chosen", async () => {
    for (const search of [{}, { zone: "" }]) {
      const utc = await shown(search);
      expect(utc.zone).toContain("UTC (");
      expect(utc.time).toContain("12:00");
      expect(utc.offset).toBe("+00:00");
    }
  });

  it("counts a half hour", async () => {
    const kolkata = await shown({ zone: "Asia/Kolkata" });
    expect(kolkata.zone).toBe("Asia/Kolkata (India Standard Time)");
    expect(kolkata.time).toContain("17:30");
    expect(kolkata.offset).toBe("+05:30");
  });

  it("follows summer time", async () => {
    const winter = await shown({ zone: "America/New_York" });
    expect(winter.time).toContain("07:00");
    expect(winter.offset).toBe("-05:00");
    vi.setSystemTime(SUMMER);
    const summer = await shown({ zone: "America/New_York" });
    expect(summer.time).toContain("08:00");
    expect(summer.offset).toBe("-04:00");
  });

  it("is open to every visitor and listed in the sitemap", () => {
    expect(accessDecision("/tools/time-zone", false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).toContain("https://usehourly.app/tools/time-zone");
  });
});
