import type { ReactNode } from "react";

import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";

/** A part of the page that did not load, with its own Try again; the other parts keep working. */
export function LoadFailed({ children, onRetry }: { children: ReactNode; onRetry: () => void }) {
  return (
    <Notice tone="danger" role="alert" className="flex flex-wrap items-center justify-between gap-2">
      {children}
      <Button variant="outline" className="h-10" onClick={onRetry}>
        Try again
      </Button>
    </Notice>
  );
}
