import { describe, expect, it } from "vitest";

import { GET } from "@/app/(main)/tools/minutes-to-decimal/table.csv/route";
import sitemap from "@/app/sitemap";
import { accessDecision } from "@/lib/route-access";

const PATH = "/tools/minutes-to-decimal/table.csv";

const download = (query = "") => GET(new Request(`https://usehourly.app${PATH}${query}`));

const lines = async (query?: string) => (await download(query).text()).split("\r\n");

describe("the minutes to decimal table as CSV", () => {
  it("lists every 5 minutes with commas", async () => {
    for (const query of ["", "?separator=", "?utm_source=a", "?separator=comma"]) {
      const rows = await lines(query);
      expect(rows.slice(0, 4)).toEqual(["minutes,decimal hours", "5,0.08", "10,0.17", "15,0.25"]);
      expect(rows.slice(-2)).toEqual(["60,1.00", ""]);
      expect(rows).toHaveLength(14);
    }
  });

  it("downloads as a named CSV file", () => {
    const { status, headers } = download();
    expect(status).toBe(200);
    expect(headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(headers.get("content-disposition")).toBe('attachment; filename="usehourly-minutes-to-decimal.csv"');
  });

  it("separates with a semicolon or a tab when asked", async () => {
    expect((await lines("?separator=semicolon"))[1]).toBe("5;0.08");
    expect((await lines("?separator=tab"))[1]).toBe("5\t0.08");
  });

  it("#1158: names the allowed separators when asked for an unknown one", async () => {
    for (const query of ["?separator=pipe", "?separator=%3B", "?separator=Comma", "?separator=constructor"]) {
      const response = download(query);
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(response.headers.has("content-disposition")).toBe(false);
      expect(await response.text()).toBe("The separator in the address must be one of: comma, semicolon, tab.");
    }
  });

  it("is open to every visitor and left out of the sitemap", () => {
    expect(accessDecision(PATH, false)).toBe("allow");
    expect(sitemap().map((entry) => entry.url)).not.toContain(`https://usehourly.app${PATH}`);
  });
});
