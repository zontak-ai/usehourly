"use client";

import { useRef } from "react";

/**
 * Sends a request that uses up a one-time link at most once: a call while one is being sent, or after one succeeded,
 * does nothing. A failure opens the lock again and is thrown on. The lock is a ref, not only the mutation's
 * `isPending`: a second press can land before the button is drawn as off.
 */
export function useSendOnce() {
  const isLocked = useRef(false);
  return async function sendOnce(send: () => Promise<void>): Promise<void> {
    if (isLocked.current) return;
    isLocked.current = true;
    try {
      await send();
    } catch (err) {
      isLocked.current = false;
      throw err;
    }
  };
}
