/**
 * Month before and after the first entry. A new account sees only the first question and its one button; the filter,
 * the Day | Whole month switch and the other tools come with the first entry.
 */

/**
 * The first entry was just logged in the month Month holds, while `entry.hasAny` still says "none": its cached answer
 * becomes true. Only real entries count, never a month still loading, or a new account would lose its first-run page.
 */
export function firstEntryLogged({
  hasEntries,
  monthHasEntries,
}: {
  hasEntries: boolean | undefined;
  monthHasEntries: boolean;
}): boolean {
  return monthHasEntries && hasEntries === false;
}

/**
 * True while the account has no entry at all: `entry.hasAny` is not true and the loaded month holds none. While
 * `hasAny` is unknown it counts as first run, so a new account never sees the tools flash on.
 */
export function isFirstRun({
  hasEntries,
  monthHasEntries,
}: {
  hasEntries: boolean | undefined;
  monthHasEntries: boolean;
}): boolean {
  return hasEntries !== true && !monthHasEntries;
}
