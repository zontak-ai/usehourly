import { describe, expect, it } from "vitest";

import { existsSync, readFileSync } from "node:fs";

/** The Play Store listing and the README are read outside the app: they must name pictures of the pages it has now. */

const SCREENSHOTS = ["1-month.png", "2-invoices.png", "3-clients.png", "4-year.png", "5-inbox.png"];

describe("the pictures the store listing and the README show", () => {
  it("lists the phone screenshots, and each one is in the repository", () => {
    const listing = readFileSync("android/store/listing.md", "utf8");
    for (const name of SCREENSHOTS) {
      expect(listing).toContain(name);
      expect(existsSync(`android/store/screenshots/${name}`), name).toBe(true);
    }
  });

  it("names no Today or Week picture or view in the listing", () => {
    const listing = readFileSync("android/store/listing.md", "utf8");
    expect(listing.match(/[\w-]*(today|week)[\w-]*\.(png|webp|jpe?g)/gi) ?? []).toEqual([]);
    expect(listing).not.toContain("Day, week and month views");
  });

  it("opens the README with the Month page picture, after any badge from another site", () => {
    const readme = readFileSync("README.md", "utf8");
    const images = [...readme.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((match) => match[1]);
    const ownImage = images.find((path) => !/^https?:\/\//.test(path));
    expect(ownImage).toBe("public/landing/tour/1-month.webp");
    expect(existsSync("public/landing/tour/1-month.webp")).toBe(true);
    expect(readme).not.toContain("week-v3.webp");
  });
});
