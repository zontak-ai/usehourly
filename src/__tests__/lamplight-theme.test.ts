import { describe, expect, it } from "vitest";

import { ROOT_VIEWPORT } from "@/lib/root-metadata";

import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");

/** Every custom property that the top-level blocks of `selector` set, comments left out. */
function tokensOf(selector: string): Record<string, string> {
  const blocks = css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(`\n${selector} {`)
    .slice(1);
  if (blocks.length === 0) throw new Error(`globals.css has no "${selector}" block`);
  const declarations = blocks.flatMap((b) => [...b.slice(0, b.indexOf("\n}")).matchAll(/(--[\w-]+):\s*([^;]+);/g)]);
  return Object.fromEntries(declarations.map((d) => [d[1], d[2].trim()]));
}

/** The owner's values (issue 1193, 2026-12-24). */
const LAMPLIGHT = {
  "--background": "#17110c",
  "--foreground": "#f2e6d2",
  "--card": "#261d16",
  "--card-foreground": "#f2e6d2",
  "--popover": "#2d231b",
  "--popover-foreground": "#f2e6d2",
  "--primary": "#f2e6d2",
  "--primary-foreground": "#17110c",
  "--secondary": "#2d231b",
  "--secondary-foreground": "#f2e6d2",
  "--muted": "#2d231b",
  "--muted-foreground": "#bcae99",
  "--accent": "#2d231b",
  "--accent-foreground": "#f2e6d2",
  "--destructive": "#e05e62",
  "--warning": "#e4914e",
  "--amber": "#ebc06a",
  "--amber-soft": "#3b2e19",
  "--control": "#352a20",
  "--control-edge": "#8c7c67",
  "--field": "#1b140f",
  "--chip-bg": "#3b2e19",
  "--chip-edge": "#a5823f",
  "--chip-ink": "#f5d99e",
  "--cancel-bg": "#54483a",
  "--cancel-ink": "#f2e6d2",
  "--success-bright": "#86c4a6",
  "--success": "#a0d9bd",
  "--success-soft": "#22342b",
  "--border": "#403328",
  "--input": "#403328",
  "--ring": "#ebc06a",
  "--chart-1": "#f2e6d2",
  "--chart-2": "#d9925a",
  "--chart-3": "#ebc06a",
  "--chart-4": "#a0d9bd",
  "--chart-5": "#bcae99",
  "--sidebar": "#1b140f",
  "--sidebar-foreground": "#f2e6d2",
  "--sidebar-primary": "#f2e6d2",
  "--sidebar-primary-foreground": "#17110c",
  "--sidebar-accent": "#2d231b",
  "--sidebar-accent-foreground": "#f2e6d2",
  "--sidebar-border": "#403328",
  "--sidebar-ring": "#ebc06a",
};

describe("Lamplight, the dark look", () => {
  const dark = tokensOf(".dark");
  const light = tokensOf(":root");

  it("has exactly the owner's colours", () => {
    expect(dark).toMatchObject(LAMPLIGHT);
  });

  it("dark warnings and problems follow the theme, and light keeps Tailwind's own colours", () => {
    expect(dark["--color-yellow-400"]).toBe("var(--warning)");
    expect(dark["--color-rose-400"]).toBe("var(--destructive)");
    expect(light["--warning"]).toBe("oklch(68.1% 0.162 75.834)");
    expect(Object.keys(light).filter((name) => /^--color-(yellow|rose)-/.test(name))).toEqual([]);
  });

  it("the browser bar has the colour of the dark page", () => {
    expect(ROOT_VIEWPORT.themeColor).toContainEqual({
      media: "(prefers-color-scheme: dark)",
      color: dark["--background"],
    });
  });
});
