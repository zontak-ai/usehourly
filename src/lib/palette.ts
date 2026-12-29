/**
 * THE colours of the app that mean something. Read the legend in docs/ui-spec.md ("Colour legend") before adding one:
 * a new hard-coded colour anywhere else fails `npm run check:rules` (the colour ratchet in packages/quality-gates, configured in quality-gates.config.mjs).
 * A `var(...)` colour follows the theme: its light and dark values live in src/app/globals.css.
 */
export const PALETTE = {
  /**
   * The one accent (the hour hand, ocean blue): the main button, today, the open tab, focus. It stays a hex, not a theme
   * token, because the stored client colour below comes from it.
   */
  accent: "#2563C9",
  /** The fill of the month's progress bar: ocean blue in light, honey in dark. */
  progress: "var(--progress)",
  /** The glow after a quick-time chip (30 min, 1 hour, 2 hours) and, its last stop, on the new row: blues in light, honey in dark. */
  brandBlend: ["var(--blend-1)", "var(--blend-2)", "var(--blend-3)"],
  /**
   * Money states on Invoices: paid, waiting, late. Paid and waiting also colour the paid and unpaid parts of the client
   * bars on Totals. Used for nothing else.
   */
  money: { paid: "var(--money-paid)", waiting: "var(--money-waiting)", late: "var(--money-late)" },
  /** Bars and lines that are not "now" (and the not invoiced part of a client bar): a soft grey in light and dark. */
  soft: "color-mix(in oklab, var(--foreground) 32%, transparent)",
} as const;

/** A client's colour when none was picked (2026-10-24: ocean blue; it used to be indigo, which read as purple). */
export const DEFAULT_CLIENT_COLOR = PALETTE.accent.toLowerCase();
