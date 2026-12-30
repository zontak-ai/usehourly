import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import TimeBetweenPage from "@/app/(main)/tools/time-between/page";
import sitemap from "@/app/sitemap";
import { accessDecision } from "@/lib/route-access";

type Search = { from?: string | string[]; to?: string | string[] };

async function page(search: Search) {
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

  it("#1174: asks again for a time given twice instead of crashing", async () => {
    for (const search of [
      { from: ["9:00", "10:00"], to: "17:30" },
      { from: "9:00", to: ["17:30", "18:00"] },
      { from: ["9:00", "10:00"], to: ["17:30", "18:00"] },
      { from: ["9:00", "9:00"], to: "17:30" },
      { from: ["", ""], to: "17:30" },
    ]) {
      const html = await page(search);
      expect(html).toContain("Write each time as hours and minutes");
      expect(html).not.toContain("<strong>");
      for (const example of ["9:00 to 17:30", "22:00 to 6:30", "8:15 to 12:00"]) {
        expect(html).toContain(`>${example}</a>`);
      }
      expect(html).not.toContain('aria-current="page"');
    }
  });

  it("links to three examples and marks the one for the times shown", async () => {
    const links = async (search: { from?: string; to?: string }) =>
      [...(await page(search)).matchAll(/<a\b([^>]*)>([^<]* to [^<]*)<\/a>/g)].map(([, attributes, text]) => ({
        text,
        href: attributes.match(/href="([^"]*)"/)?.[1].replace("&amp;", "&"),
        isCurrent: attributes.includes('aria-current="page"'),
      }));
    const current = async (search: { from?: string; to?: string }) =>
      (await links(search)).filter((link) => link.isCurrent).map((link) => link.text);

    expect((await links({})).map((link) => [link.text, link.href])).toEqual([
      ["9:00 to 17:30", "/tools/time-between?from=9:00&to=17:30"],
      ["22:00 to 6:30", "/tools/time-between?from=22:00&to=6:30"],
      ["8:15 to 12:00", "/tools/time-between?from=8:15&to=12:00"],
    ]);
    expect(await current({})).toEqual(["9:00 to 17:30"]);
    expect(await current({ from: "22:00", to: "6:30" })).toEqual(["22:00 to 6:30"]);
    expect(await current({ from: "08:15", to: "12:00" })).toEqual(["8:15 to 12:00"]);
    expect(await current({ from: "10:00", to: "11:00" })).toEqual([]);
  });

  it("puts the times in the fields, two digits to the hour", async () => {
    const values = async (search: Search) =>
      [...(await page(search)).matchAll(/<input[^>]*type="time"[^>]*value="([^"]*)"/g)].map((match) => match[1]);
    expect(await values({})).toEqual(["09:00", "17:30"]);
    expect(await values({ from: "8:15", to: "12:00" })).toEqual(["08:15", "12:00"]);
    expect(await values({ from: "24:00", to: "17" })).toEqual(["", ""]);
  });

  it("says when the end is on the next day", async () => {
    expect(await page({ from: "22:30", to: "1:15" })).toContain("The end is on the next day.");
    for (const search of [{}, { from: "9:00", to: "9:00" }]) {
      expect(await page(search)).not.toContain("next day");
    }
  });

  it("is open to every visitor and listed in the sitemap", () => {
    expect(accessDecision("/tools/time-between", false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).toContain("https://usehourly.app/tools/time-between");
  });
});
