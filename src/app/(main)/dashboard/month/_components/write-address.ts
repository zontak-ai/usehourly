/**
 * Changes the address in place. `push` for what a person opens (a day, a view), so Back returns to it; `replace` for
 * stepping with ‹ › (a dozen steps are not a dozen Backs). Next follows both, so the page re-reads the address.
 */
export function writeAddress(changes: Record<string, string | null>, how: "push" | "replace") {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(changes)) {
    if (v) url.searchParams.set(k, v);
    else url.searchParams.delete(k);
  }
  if (url.href === window.location.href) return;
  if (how === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}
