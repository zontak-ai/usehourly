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

  it("#1151: asks again for a time without a colon instead of crashing", async () => {
    for (const search of [
      { from: "9", to: "17:30" },
      { from: "9:00", to: "17" },
      { from: "abc", to: "17:30" },
    ]) {
      const html = await page(search);
      expect(html).toContain("Write each time as hours and minutes");
      expect(html).not.toContain("<strong>");
    }
  });

  it("#1151: uses the example's time for a missing one and ignores spaces around the minutes", async () => {
    expect(await page({ to: "12:00" })).toContain("3:00, or 3.00 hours");
    expect(await page({ from: "10:00" })).toContain("7:30, or 7.50 hours");
    expect(await answer("9: 15 ", "10:00")).toBe("0:45, or 0.75 hours");
  });

  it("offers a form that asks for the two times in the address, filled with the times shown", async () => {
    const example = await page({});
    expect(example).toMatch(/<form(?=[^>]*method="get")[^>]*action="\/tools\/time-between"/);
    expect(example).toMatch(/<label[^>]*for="from"[^>]*>From<\/label>/);
    expect(example).toMatch(/<label[^>]*for="to"[^>]*>To<\/label>/);
    expect(example).toMatch(/<input(?=[^>]*name="from")(?=[^>]*type="time")[^>]*value="09:00"/);
    expect(example).toMatch(/<input(?=[^>]*name="to")(?=[^>]*type="time")[^>]*value="17:30"/);
    expect(example).toMatch(/<button[^>]*type="submit"[^>]*>Calculate<\/button>/);

    const chosen = await page({ from: "8:15", to: "12:00" });
    expect(chosen).toContain('value="08:15"');
    expect(chosen).toContain('value="12:00"');
  });

  it("is open to every visitor and listed in the sitemap", () => {
    expect(accessDecision("/tools/time-between", false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).toContain("https://usehourly.app/tools/time-between");
  });
});
