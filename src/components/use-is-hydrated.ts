"use client";

import { useSyncExternalStore } from "react";

const noSubscription = () => () => undefined;

/**
 * True once React has hydrated the page in the browser; false on the server and in the first paint. A button the
 * server already drew does nothing (or does the browser's default) when tapped before then, so callers disable it.
 */
export function useIsHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}
