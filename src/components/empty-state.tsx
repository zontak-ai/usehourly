import type { ReactNode } from "react";

import { cn } from "cn";
import type { LucideIcon } from "lucide-react";

/**
 * The one "nothing here yet" box: a solid card with the surface of the cards beside it. A dashed outline is only for a
 * control that adds something.
 */
export function EmptyState({
  icon: Icon,
  title,
  children,
  className,
}: {
  icon?: LucideIcon;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "bg-card text-muted-foreground flex flex-col items-center gap-2 rounded-3xl border p-6 text-center text-sm shadow-[var(--shadow-sheet)]",
        className,
      )}
    >
      {Icon && (
        // In dark, `bg-muted` is hardly visible on the card: a step of the foreground keeps the tile apart.
        <span
          aria-hidden
          className="bg-muted dark:bg-foreground/15 grid size-12 shrink-0 place-items-center rounded-full"
        >
          <Icon className="size-6" />
        </span>
      )}
      {/* A paragraph, not a heading: a card with a heading has a tinted header band. */}
      {title && <p className="text-foreground text-base font-semibold">{title}</p>}
      <div className="flex max-w-md flex-col items-center gap-2">{children}</div>
    </div>
  );
}
