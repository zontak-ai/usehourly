"use client";

import type { ReactNode } from "react";

import { useSweepIn } from "@/components/use-sweep-in";

/** A thin bar that fills to `fraction` (0 to 1): the drawing for a figure that is a share of something. */
export function ShareBar({ fraction, label }: { fraction: number; label: string }) {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const shown = useSweepIn(f);
  return (
    <div role="img" aria-label={label} className="bg-muted h-1.5 w-20 overflow-hidden rounded-full">
      <div
        className="bg-foreground/40 h-full rounded-full transition-[width] duration-700"
        style={{ width: `${shown * 100}%` }}
      />
    </div>
  );
}

/**
 * A stat tile: a mono label, a big figure that shows, an optional note, and a small
 * drawing on the right that says what the figure is a share of. `display` turns the counted number into words
 * (money, hours); the default is the plain number. The tile itself stays still.
 */
export function StatTile({
  label,
  value,
  display = String,
  hint,
  tone = "",
  children,
  className = "",
  corner = false,
  accent,
  title,
}: {
  label: string;
  value: number;
  display?: (n: number) => string;
  hint?: string;
  tone?: string;
  children?: ReactNode;
  className?: string;
  /** Put the drawing in the top corner and let the figure use the whole width (for long figures such as money). */
  corner?: boolean;
  /** A colour for the top edge (a client's own colour, for example). */
  accent?: string;
  /** A line above the figure, such as a name with its colour dot. */
  title?: ReactNode;
}) {
  return (
    <dl
      style={accent ? { borderTop: `3px solid ${accent}` } : undefined}
      className={`bg-card ring-foreground/10 relative flex gap-3 overflow-hidden rounded-3xl p-5 shadow-[var(--shadow-sheet)] ring-1 ${corner ? "flex-col justify-end" : "items-center justify-between"} ${className}`}
    >
      <div className="min-w-0">
        {title && (
          <p className="font-display mb-3 flex items-center gap-2 truncate text-lg leading-tight font-extrabold">
            {title}
          </p>
        )}
        <dd
          className={`font-display order-1 font-extrabold ${corner ? "text-2xl sm:text-3xl" : "truncate text-4xl"} leading-none tabular-nums ${tone}`}
        >
          {display(value)}
        </dd>
        <dt className="text-foreground/75 order-2 mt-2 font-mono text-[11px] tracking-widest uppercase">{label}</dt>
        {hint && <p className="text-muted-foreground mt-1 text-xs">{hint}</p>}
      </div>
      {children && (
        <div aria-hidden className={corner ? "absolute top-4 right-4 origin-top-right scale-75" : "shrink-0"}>
          {children}
        </div>
      )}
    </dl>
  );
}
