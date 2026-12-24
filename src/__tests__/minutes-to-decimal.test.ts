import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import MinutesToDecimalPage from "@/app/(main)/tools/minutes-to-decimal/page";
import sitemap from "@/app/sitemap";
import { accessDecision } from "@/lib/route-access";

async function rows(search: { step?: string }) {
  const html = renderToStaticMarkup(await MinutesToDecimalPage({ searchParams: Promise.resolve(search) }));
  return [...html.matchAll(/<td[^>]*>(\d+)<\/td><td[^>]*>([\d.]+)<\/td>/g)].map((m) => `${m[1]}=${m[2]}`);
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

  it("is open to every visitor and listed in the sitemap", () => {
    expect(accessDecision("/tools/minutes-to-decimal", false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).toContain("https://usehourly.app/tools/minutes-to-decimal");
  });
});
