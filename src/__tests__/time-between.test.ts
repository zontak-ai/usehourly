import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import TimeBetweenPage from "@/app/(main)/tools/time-between/page";
import sitemap from "@/app/sitemap";
import { accessDecision } from "@/lib/route-access";

async function page(search: { from?: string; to?: string }) {
  return renderToStaticMarkup(await TimeBetweenPage({ searchParams: Promise.resolve(search) }));
}

const answer = async (from: string, to: string) => (await page({ from, to })).match(/<strong>(.*)<\/strong>/)?.[1];

describe("the time between two times", () => {
  it("shows an example until two times are chosen", async () => {
    for (const search of [{}, { from: "", to: "" }]) {
      const html = await page(search);
      expect(html).toContain("From 9:00 to 17:30: ");
      expect(html).toContain("8:30, or 8.50 hours");
    }
  });

  it("works out the times in the address, over midnight too", async () => {
    expect(await answer("8:15", "12:00")).toBe("3:45, or 3.75 hours");
    expect(await answer("22:00", "6:30")).toBe("8:30, or 8.50 hours");
    expect(await answer("9:00", "9:00")).toBe("0:00, or 0.00 hours");
    expect(await answer("0:00", "23:59")).toBe("23:59, or 23.98 hours");
  });

  it("asks again for numbers that are no time of day", async () => {
    for (const from of ["24:00", "9:60", "9:ab", "-1:00"]) {
      expect(await page({ from, to: "17:00" })).toContain("Write each time as hours and minutes");
    }
  });

  it("is open to every visitor and listed in the sitemap", () => {
    expect(accessDecision("/tools/time-between", false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).toContain("https://usehourly.app/tools/time-between");
  });
});
