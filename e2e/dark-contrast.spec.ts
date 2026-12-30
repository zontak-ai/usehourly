import type { Locator, Page } from "@playwright/test";

import { dayPanel, expect, openEntryEdit, setTheme, signUpByApi, startDemo, test } from "./helpers";

// Today, the search field, the hours calculator and the segmented switches on a phone, and the empty Clients page on a
// phone and a wide screen, in dark and in light: the page, the cards and the controls are told apart by contrast,
// measured the WCAG way. A control's edge or fill is measured against the surface it sits on (its parent's background),
// never its own fill.
test.use({ viewport: { width: 390, height: 844 } });

type Rgba = { r: number; g: number; b: number; a: number };
type Colours = {
  fill: string;
  edge: string;
  /** The colour of a 1px box-shadow ring, or "" when there is none. */
  ring: string;
  text: string;
  surfaces: string[];
  opacity: number;
  height: number;
};

const EDGE_MIN = 3;
const TEXT_MIN = 4.5;
const TRACK_MIN = 1.3; // a segmented track is a fill, not a control's edge: it only has to show; the chosen pill's ring carries the 3:1
const PHONE_BUTTON_MIN_HEIGHT = 40; // the least a phone button may be; a default-size Button measures 45 px in CI, unchanged by this restyle
const CANCEL_APART = 1.2; // Cancel has no edge: its grey fill alone must step away from the card

/** An oklab() colour as sRGB (the matrices of the CSS Color 4 specification), each channel clipped to 0..1. */
function fromOklab(L: number, a: number, b: number, alpha: number): Rgba {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (c: number) => Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
  return {
    r: gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha,
  };
}

/**
 * Reads a computed colour. The sRGB forms and oklab() (what a class like bg-foreground/15 computes to) are accepted; a
 * class that yields another form, such as oklch, fails by name.
 */
function parseColour(raw: string, what: string): Rgba {
  const oklab = raw.match(/^oklab\(\s*([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (oklab) return fromOklab(Number(oklab[1]), Number(oklab[2]), Number(oklab[3]), alphaOf(oklab[4]));
  const legacy = raw.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (legacy) {
    const [r, g, b] = [legacy[1], legacy[2], legacy[3]].map((n) => Number(n) / 255);
    return { r, g, b, a: alphaOf(legacy[4]) };
  }
  const srgb = raw.match(/^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (srgb) return { r: Number(srgb[1]), g: Number(srgb[2]), b: Number(srgb[3]), a: alphaOf(srgb[4]) };
  throw new Error(`${what}: unsupported colour format "${raw}" (expected rgb(), rgba(), color(srgb ...) or oklab())`);
}

function alphaOf(raw: string | undefined): number {
  if (raw === undefined) return 1;
  return raw.endsWith("%") ? Number(raw.slice(0, -1)) / 100 : Number(raw);
}

/** Lays a translucent colour over an opaque one. */
function blend(top: Rgba, under: Rgba): Rgba {
  const mix = (t: number, u: number) => t * top.a + u * (1 - top.a);
  return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The surface a control sits on: its ancestors' backgrounds, from the parent up, blended down to the first opaque one. */
function surfaceOf(c: Colours, what: string): Rgba {
  const layers: Rgba[] = [];
  for (const raw of c.surfaces) {
    const layer = parseColour(raw, `${what} surface`);
    if (layer.a === 0) continue;
    layers.push(layer);
    if (layer.a === 1) break;
  }
  const base = layers.pop();
  if (base?.a !== 1) throw new Error(`${what}: no opaque surface under it (${c.surfaces.join(", ")})`);
  return layers.reduceRight((under, top) => blend(top, under), base);
}

/** A control's own fill, laid over its surface when it is translucent. */
function fillOf(c: Colours, what: string): Rgba {
  const fill = parseColour(c.fill, `${what} fill`);
  return fill.a === 1 ? fill : blend(fill, surfaceOf(c, what));
}

/** Base state only: no hover (the mouse is in the corner) and no focus, then the computed colours. */
async function read(page: Page, control: Locator): Promise<Colours> {
  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // A colour mid-fade is neither state: a focus edge after the blur, the theme switch, and the glow a just-logged entry
  // row plays on its background (glowEntry). Wait until every animation that ends has ended (a cancelled one counts as
  // ended); a looping one (a spinner) never ends, so it is left out.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  await expect(control).toBeVisible();
  return control.evaluate((el) => {
    const s = getComputedStyle(el);
    const surfaces: string[] = [];
    for (let p = el.parentElement; p; p = p.parentElement) surfaces.push(getComputedStyle(p).backgroundColor);
    // Computed box-shadow lists each shadow as "colour x y blur spread"; the ring is the one that only spreads 1px.
    const ring = s.boxShadow.match(/((?:rgba?|color|oklab|oklch)\([^()]*\)) 0px 0px 0px 1px/)?.[1] ?? "";
    return {
      fill: s.backgroundColor,
      edge: s.borderTopColor,
      ring,
      text: s.color,
      surfaces,
      opacity: Number(s.opacity),
      height: el.getBoundingClientRect().height,
    };
  });
}

function edgeRatio(c: Colours, what: string): number {
  return contrast(parseColour(c.edge, `${what} edge`), surfaceOf(c, what));
}

function textOnFill(c: Colours, what: string): number {
  return contrast(blend(parseColour(c.text, `${what} text`), fillOf(c, what)), fillOf(c, what));
}

function textOnSurface(c: Colours, what: string): number {
  return contrast(blend(parseColour(c.text, `${what} text`), surfaceOf(c, what)), surfaceOf(c, what));
}

/** Fails under `min`; prints the measured ratio first, so the numbers of both themes stand in the CI log. */
function atLeast(ratio: number, min: number, what: string) {
  console.log(`[contrast] ${what}: ${ratio.toFixed(2)}:1 (at least ${min}:1)`);
  expect(ratio, what).toBeGreaterThanOrEqual(min);
}

/** A segmented switch: its track shows on the page, the chosen pill's ring reads on the track, and every word reads. */
async function expectSegments(
  page: Page,
  { track, pills, chosen }: { track: Locator; pills: Locator; chosen: Locator },
  what: string,
) {
  const trackColours = await read(page, track);
  const shows = contrast(fillOf(trackColours, what), surfaceOf(trackColours, what));
  atLeast(shows, TRACK_MIN, `${what} track`);
  const on = await read(page, chosen);
  const ring = blend(parseColour(on.ring, `${what} chosen ring`), surfaceOf(on, what));
  atLeast(contrast(ring, surfaceOf(on, what)), EDGE_MIN, `${what} chosen pill's ring`);
  for (const pill of await pills.all()) {
    const words = (await pill.innerText()).replace(/\s+/g, " ");
    atLeast(textOnFill(await read(page, pill), what), TEXT_MIN, `${what} words "${words}"`);
  }
}

for (const theme of ["dark", "light"] as const) {
  test(`at 390 px in ${theme}: the search field, the calculator fields and the segmented switches can be seen`, async ({
    page,
  }) => {
    await startDemo(page);
    const open = async (path: string, shown: Locator) => {
      await page.goto(path);
      await expect(shown).toBeVisible();
      await setTheme(page, theme);
    };

    await test.step("Account's search field has an edge on the page", async () => {
      const search = page.getByRole("button", { name: "Search", exact: true }).filter({ hasText: /Search settings/ });
      await open("/dashboard/account", search);
      atLeast(edgeRatio(await read(page, search), "Search settings"), EDGE_MIN, `Search settings edge ${theme}`);
    });

    await test.step("both fields of the hours calculator have an edge on their card", async () => {
      const times = page.getByLabel("One time per line");
      await open("/tools/hours-calculator", times);
      for (const [name, field] of [
        ["times", times],
        ["rate", page.getByLabel(/^Hourly rate/)],
      ] as const) {
        atLeast(edgeRatio(await read(page, field), name), EDGE_MIN, `calculator ${name} field edge ${theme}`);
      }
    });

    await test.step("Totals' period switch", async () => {
      const period = page.getByRole("group", { name: "Period" });
      await open("/dashboard/report", period);
      const pills = period.getByRole("button");
      const chosen = period.getByRole("button", { pressed: true });
      await expectSegments(page, { track: period, pills, chosen }, `Totals period ${theme}`);
    });

    await test.step("the Invoices tabs", async () => {
      const tabs = page.getByRole("tablist", { name: "Show invoices" });
      await open("/dashboard/invoices", tabs);
      const pills = tabs.getByRole("tab");
      const chosen = tabs.getByRole("tab", { selected: true });
      await expectSegments(page, { track: tabs, pills, chosen }, `Invoices tabs ${theme}`);
    });
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`Today at 390 px in ${theme}: Log time, minute buttons, the time field, Cancel and Delete meet contrast`, async ({
    page,
  }) => {
    await startDemo(page);
    await page.goto("/dashboard/today"); // Today opens the day in Month
    await setTheme(page, theme);
    const day = dayPanel(page);
    const log = day.getByRole("button", { name: /^Log time/ });
    const time = day.getByLabel("Time to add");

    await test.step("Log time keeps its accent when off, and its words read on it when on", async () => {
      await time.fill("");
      await expect(log).toBeDisabled();
      const off = await read(page, log);
      expect(off.opacity, `Log time opacity when off ${theme}`).toBeGreaterThanOrEqual(0.7);
      await time.fill("1:00");
      await expect(log).toBeEnabled();
      const on = await read(page, log);
      expect(on.fill, `Log time keeps its fill when off ${theme}`).toBe(off.fill);
      expect(textOnFill(on, "Log time"), `Log time text ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);
    });

    await test.step("the minute buttons and the time field have edges that read on the card", async () => {
      for (const name of ["30 min", "1 hour", "2 hours"]) {
        const chip = await read(page, day.getByRole("button", { name, exact: true }));
        expect(edgeRatio(chip, name), `minute edge ${name} ${theme}`).toBeGreaterThanOrEqual(EDGE_MIN);
        expect(textOnFill(chip, name), `minute text ${name} ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);
      }
      const field = await read(page, time);
      expect(edgeRatio(field, "time field"), `time field edge ${theme}`).toBeGreaterThanOrEqual(EDGE_MIN);
      // A typed time turns Start timer off and dims it: clear the box to measure it as it looks when it can be pressed.
      await time.fill("");
      const startButton = day.getByRole("button", { name: "Start timer" });
      await expect(startButton).toBeEnabled();
      atLeast(edgeRatio(await read(page, startButton), "Start timer"), EDGE_MIN, `Start timer edge ${theme}`);
      await time.fill("1:00");
    });

    const card = await test.step("log 1:00 and open it for editing", async () => {
      await log.click();
      await expect(time).toHaveValue("");
      return openEntryEdit(day);
    });

    await test.step("in the edit form: minute buttons, Cancel, Save and Delete", async () => {
      const plus = card.getByRole("button", { name: "+ 15 min", exact: true });
      for (const name of ["− 15 min", "+ 15 min", "+ 30 min"]) {
        const chip = await read(page, card.getByRole("button", { name, exact: true }));
        expect(edgeRatio(chip, name), `minute edge ${name} ${theme}`).toBeGreaterThanOrEqual(EDGE_MIN);
        expect(textOnFill(chip, name), `minute text ${name} ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);
      }
      // Below 768 px the Button's own max-md:h-10 outranks the chip's h-9, so on a phone the chip is never under 40 px.
      // Its row may stretch it taller (45 px in CI), and this restyle does not change its size.
      expect((await read(page, plus)).height, `minute button height ${theme}`).toBeGreaterThanOrEqual(
        PHONE_BUTTON_MIN_HEIGHT,
      );

      const cancel = await read(page, card.getByRole("button", { name: "Cancel", exact: true }));
      expect(textOnFill(cancel, "Cancel"), `Cancel text ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);
      const cancelFill = fillOf(cancel, "Cancel");
      const cancelSurface = surfaceOf(cancel, "Cancel");
      expect(contrast(cancelFill, cancelSurface), `Cancel fill differs from the card ${theme}`).toBeGreaterThan(
        CANCEL_APART,
      );
      expect(cancel.height, `Cancel height ${theme}`).toBeGreaterThanOrEqual(PHONE_BUTTON_MIN_HEIGHT);

      const save = await read(page, card.getByRole("button", { name: "Save", exact: true }));
      expect(textOnFill(save, "Save"), `Save text ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);

      const remove = await read(page, card.getByRole("button", { name: "Delete", exact: true }));
      expect(edgeRatio(remove, "Delete"), `Delete edge ${theme}`).toBeGreaterThanOrEqual(EDGE_MIN);
      expect(textOnSurface(remove, "Delete"), `Delete text ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);
    });

    await test.step("the final Delete entry is solid red with readable words, and Cancel keeps the entry", async () => {
      const edits = day.getByRole("button", { name: "Edit", exact: true });
      const entries = await edits.count();
      await card.getByRole("button", { name: "Delete", exact: true }).click();
      const ask = day.getByRole("region", { name: "Delete this entry?" });
      const final = await read(page, ask.getByRole("button", { name: "Delete entry" }));
      expect(textOnFill(final, "Delete entry"), `Delete entry text ${theme}`).toBeGreaterThanOrEqual(TEXT_MIN);
      await ask.getByRole("button", { name: "Cancel" }).click();
      await expect(ask).toBeHidden();
      await expect(edits).toHaveCount(entries); // the entry is still listed
    });
  });

  test(`Clients with no client in ${theme}: the New client button stands out on its card at 390 and 1440 px`, async ({
    page,
  }) => {
    await signUpByApi(page);
    await page.goto("/dashboard/clients");
    const add = page.getByRole("button", { name: "New client" });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(add).toBeVisible();
      await setTheme(page, theme);
      const button = await read(page, add);
      const where = `New client at ${width} px ${theme}`;
      expect(contrast(fillOf(button, where), surfaceOf(button, where)), `${where}: fill`).toBeGreaterThanOrEqual(
        EDGE_MIN,
      );
      expect(textOnFill(button, where), `${where}: words`).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  });
}
