import { afterEach, describe, expect, it, vi } from "vitest";

import { glowEntry, halo, haloColour } from "@/components/time-reward";
import { invoiceState } from "@/lib/invoice-list";
import { DEFAULT_CLIENT_COLOR, PALETTE } from "@/lib/palette";

import { existsSync, readFileSync } from "node:fs";

/** The colour legend (docs/ui-spec.md) and the palette must not drift apart. */
const spec = readFileSync("docs/ui-spec.md", "utf8");

const names = Object.entries(PALETTE).flatMap(([key, value]) =>
  typeof value === "object" && !Array.isArray(value)
    ? Object.keys(value).map((k) => `PALETTE.${key}.${k}`)
    : [`PALETTE.${key}`],
);

const css = readFileSync("src/app/globals.css", "utf8");

/** The first block of `selector` in globals.css: for `:root` that is the one with the base values. */
function block(selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, `${selector} is missing from globals.css`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf("\n}", start));
}
const LOOKS = { light: block(":root"), dark: block(".dark") };
type Look = keyof typeof LOOKS;

/** The hex a token holds in one look; fails when that look does not define it as a 6-digit hex. */
function token(name: string, look: Look): string {
  const hex = new RegExp(`^\\s*${name}:\\s*(#[0-9a-f]{6});`, "im").exec(LOOKS[look])?.[1];
  if (!hex) throw new Error(`${name} is not a 6-digit hex in the ${look} block of globals.css`);
  return hex.toLowerCase();
}

/** The hex a palette colour `var(--name)` shows in one look. */
function resolve(colour: string, look: Look): string {
  const name = /^var\((--[\w-]+)\)$/.exec(colour)?.[1];
  if (!name) throw new Error(`${colour} does not follow the theme`);
  return token(name, look);
}

/** WCAG contrast of two hex colours. */
function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("colour legend", () => {
  it("lists every palette colour by name", () => {
    for (const name of names) expect(spec, `${name} is missing from the legend`).toContain(name);
  });

  it("every palette colour is a real colour", () => {
    const all = Object.values(PALETTE)
      .flatMap((v) => (typeof v === "object" ? Object.values(v) : [v]))
      .flat();
    for (const c of all) {
      const inEachLook = c.startsWith("var(") ? [resolve(c, "light"), resolve(c, "dark")] : [c];
      for (const real of inEachLook) expect(real).toMatch(/^(#[0-9a-f]{6}|color-mix\(.+\))$/i);
    }
  });

  it("the guard's baseline names only files that still exist, and only counts that are positive", () => {
    const baseline = JSON.parse(readFileSync("scripts/colour-baseline.json", "utf8")) as Record<string, number>;
    for (const [file, n] of Object.entries(baseline)) {
      expect(existsSync(file), `${file} was deleted: run npm run check:colours -- --write`).toBe(true);
      expect(n).toBeGreaterThan(0);
    }
  });
});

describe("colours that follow the theme", () => {
  const today = "2026-12-24";
  const paid = invoiceState({ due_date: "2026-12-20", paid_date: "2026-12-18" }, today);
  const waiting = invoiceState({ due_date: "2026-12-29", paid_date: null }, today);
  const late = invoiceState({ due_date: "2026-12-12", paid_date: null }, today);

  it("an invoice's dot keeps its light colour and is warm in dark, beside the same words", () => {
    const shown = [paid, waiting, late].map((s) => [s.words, resolve(s.colour, "light"), resolve(s.colour, "dark")]);
    expect(shown).toEqual([
      ["Paid Dec 18", "#1fb8a0", "#86c4a6"],
      ["Due in 5 days", "#2563c9", "#ebc06a"],
      ["12 days late", "#ff5d73", "#e05e62"],
    ]);
  });

  it("in dark, every dot is at least 3:1 against the card", () => {
    for (const s of [paid, waiting, late])
      expect(contrast(resolve(s.colour, "dark"), token("--card", "dark")), s.words).toBeGreaterThanOrEqual(3);
  });

  it.each(["light", "dark"] as const)("in %s, a control's edge is at least 3:1 against the page and a card", (look) => {
    for (const surface of ["--background", "--card"]) {
      const ratio = contrast(token("--control-edge", look), token(surface, look));
      expect(ratio, `--control-edge against ${surface}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("the month's progress bar is ocean blue in light and honey in dark", () => {
    expect(resolve(PALETTE.progress, "light")).toBe("#2563c9");
    expect(resolve(PALETTE.progress, "dark")).toBe("#ebc06a");
  });

  it("each quick-time chip's halo is a blue in light and a honey in dark", () => {
    const chips = [30, 60, 120].map(haloColour);
    expect(chips.map((c) => resolve(c, "light"))).toEqual(["#7cc4ec", "#5aa8e6", "#2563c9"]);
    expect(chips.map((c) => resolve(c, "dark"))).toEqual(["#f6dca0", "#ebc06a", "#e0a83f"]);
  });

  it("a client without a picked colour is still stored as ocean blue", () => {
    expect(DEFAULT_CLIENT_COLOR).toBe("#2563c9");
  });
});

describe("the glows after logging time", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A page in one look that holds one entry row; the row records the keyframes it is asked to play. */
  function pageWithRow(look: Look) {
    const played: Keyframe[][] = [];
    const animate = (frames: Keyframe[]) => {
      played.push(frames);
      return {} as Animation;
    };
    const row = { animate } as Partial<HTMLElement> as HTMLElement;
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
    vi.stubGlobal("document", {
      documentElement: { classList: { contains: (c: string) => c === "dark" && look === "dark" } },
      querySelector: (selector: string) => (selector === '[data-entry-id="entry-1"]' ? row : null),
    });
    return { row, played };
  }

  it.each([
    ["light", "color-mix(in oklab, var(--blend-3) 30%, transparent)"],
    ["dark", "color-mix(in oklab, color-mix(in oklab, var(--blend-3) 70%, white) 30%, transparent)"],
  ] as const)("the new row glows from the blend's last colour in %s, not from the accent", (look, start) => {
    const { played } = pageWithRow(look);
    glowEntry("entry-1");
    expect(played).toEqual([[{ backgroundColor: start }, { backgroundColor: "transparent" }]]);
  });

  it.each([
    ["light", "#10b981"],
    ["dark", "color-mix(in oklab, #10b981 70%, white)"],
  ] as const)("a client's own colour keeps its ring in %s", (look, ring) => {
    const { row, played } = pageWithRow(look);
    halo(row, "#10b981");
    expect(played).toEqual([
      [
        { boxShadow: `0 0 0 0 color-mix(in oklab, ${ring} 70%, transparent)` },
        { boxShadow: `0 0 0 6px color-mix(in oklab, ${ring} 45%, transparent)`, offset: 0.35 },
        { boxShadow: `0 0 0 14px color-mix(in oklab, ${ring} 0%, transparent)` },
      ],
    ]);
  });
});
