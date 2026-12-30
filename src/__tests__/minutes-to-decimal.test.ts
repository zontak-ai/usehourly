import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import MinutesToDecimalPage from "@/app/(main)/tools/minutes-to-decimal/page";
import sitemap from "@/app/sitemap";
import { accessDecision } from "@/lib/route-access";

type Search = { step?: string | string[] };

const BAD_STEP_MESSAGE =
  "The step in the address must be a whole number of minutes that divides 60, such as 5, 10 or 15. This table uses steps of 5.";

async function render(search: Search) {
  const html = renderToStaticMarkup(await MinutesToDecimalPage({ searchParams: Promise.resolve(search) }));
  const table = [...html.matchAll(/<td[^>]*>(\d+)<\/td><td[^>]*>([\d.]+)<\/td>/g)].map((m) => `${m[1]}=${m[2]}`);
  return { html, table };
}

async function rows(search: Search) {
  return (await render(search)).table;
}

describe("the minutes to decimal hours table", () => {
  it("goes in steps of 5 minutes up to the hour", async () => {
    for (const search of [{}, { step: "" }]) {
      const table = await rows(search);
      expect(table).toHaveLength(12);
      expect(table.slice(0, 3)).toEqual(["5=0.08", "10=0.17", "15=0.25"]);
      expect(table.at(-1)).toBe("60=1.00");
    }
  });

  it("takes another step from the address", async () => {
    expect(await rows({ step: "10" })).toEqual(["10=0.17", "20=0.33", "30=0.50", "40=0.67", "50=0.83", "60=1.00"]);
    expect(await rows({ step: "15" })).toEqual(["15=0.25", "30=0.50", "45=0.75", "60=1.00"]);
    expect(await rows({ step: "30" })).toEqual(["30=0.50", "60=1.00"]);
  });

  it.each([
    { step: "7" },
    { step: "0" },
    { step: "-5" },
    { step: "abc" },
    { step: "7.5" },
    { step: "15abc" },
    { step: "90" },
    { step: "120" },
    { step: "1000000000000" },
    { step: "Infinity" },
    { step: ["15", "30"] },
  ])("#1144: %j shows the 5-minute table and a message instead of crashing", async (search) => {
    const { html, table } = await render(search);
    expect(table).toHaveLength(12);
    expect(table[0]).toBe("5=0.08");
    expect(table.at(-1)).toBe("60=1.00");
    expect(html).toContain(BAD_STEP_MESSAGE);
  });

  it("shows no message for a missing, empty or valid step", async () => {
    for (const search of [{}, { step: "" }]) {
      const { html, table } = await render(search);
      expect(table).toHaveLength(12);
      expect(html).not.toContain("The step in the address");
    }
    for (const step of [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60]) {
      const { html, table } = await render({ step: String(step) });
      expect(table).toHaveLength(60 / step);
      expect(table.at(-1)).toBe("60=1.00");
      expect(html).not.toContain("The step in the address");
    }
  });

  it("has a box for any number of minutes, starting at 50", async () => {
    const { html } = await render({});
    expect(html).toMatch(/<input[^>]*value="50"/);
    expect(html).toContain("0.83 hours");
  });

  it("is open to every visitor and listed in the sitemap", () => {
    expect(accessDecision("/tools/minutes-to-decimal", false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).toContain("https://usehourly.app/tools/minutes-to-decimal");
  });
});
