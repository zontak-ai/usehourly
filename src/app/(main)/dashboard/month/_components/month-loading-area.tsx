"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { Skeleton } from "@/components/ui/skeleton";

/**
 * The Time page's content under the totals strip. While it loads it shows one skeleton at least as high as the content
 * that stood there last, so the page keeps its height and the scroll position when another month opens.
 */
export function MonthLoadingArea({ isLoading, children }: { isLoading: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // The height is kept in a CSS variable that only the skeleton reads: it must be known before the content is gone,
  // and writing it must not render the page again.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      el.style.setProperty("--last-height", `${entry.contentRect.height}px`);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    // The same spacing as the page's body (PageShell), whose children these were.
    <div ref={ref} className="flex flex-col gap-3 sm:gap-5">
      {isLoading ? <Skeleton className="min-h-[max(24rem,var(--last-height,0px))] w-full" /> : children}
    </div>
  );
}
