"use client";

/** The fill of a segmented track: a tint of the text colour, so it shows on the page and on a card in both themes. */
export const SEGMENT_FILL = "bg-foreground/15";

/** The chosen option's raised pill; its ring keeps 3:1 against the track. */
export const SEGMENT_CHOSEN = "bg-card text-foreground shadow-sm ring-1 ring-muted-foreground dark:bg-foreground/15";

/** The grey track a row of segmented pills sits on (docs/ui-spec.md, "Segmented filters"). */
export const SEGMENT_TRACK = `m-0 flex gap-1 rounded-full border-0 ${SEGMENT_FILL} p-1`;

/** One pill of a segmented filter: the chosen one is a raised WHITE pill, never solid ink or the accent. */
export function segmentClass(on: boolean): string {
  return `inline-flex min-h-11 items-center justify-center rounded-full px-4 font-medium text-sm transition-colors sm:min-h-9 ${
    on ? SEGMENT_CHOSEN : "text-foreground/75 hover:text-foreground"
  }`;
}

/**
 * A choice between two to four views of the same thing (Month: Day | Month; the entries list: By day | By
 * project; Totals: This month | This year | All time | Tax year). Buttons with `aria-pressed`, so a screen reader
 * hears which one is on.
 */
export function SegmentedSwitch<T extends string>({
  label,
  options,
  value,
  onChange,
  className = "",
}: {
  /** The group's name for a screen reader ("Show", "Group the list"). */
  label: string;
  options: readonly (readonly [id: T, label: string])[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <fieldset aria-label={label} className={`${SEGMENT_TRACK} ${className}`}>
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`${segmentClass(value === id)} flex-1 sm:flex-none`}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}
