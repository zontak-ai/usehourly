import type { ReactNode } from "react";

import { cn } from "cn";

import { SwipeArea, type SwipeDirection } from "@/components/swipe-area";
import { adminLinks, navLinks } from "@/navigation/sidebar/sidebar-items";

/**
 * The one frame every dashboard page uses (the Week page set the pattern): a single main card with a tinted header
 * band (title, a line of explanation, the page's main controls) and all of the page's content inside it. On a phone
 * the card runs edge to edge. The surface is tinted and the borders inside it are a notch darker (a local --border)
 * so white cards stand out from it. Content sits directly on the card's surface: cards go one level deep, never inside
 * another card, so use plain sections (a heading, a divider, spacing) for anything that would be a third level.
 */
export function PageShell({
  nav,
  title,
  description,
  descriptionOnPhone = false,
  inlineDescription = false,
  actions,
  onSwipe,
  children,
}: {
  /** The page's id in the menu (sidebar-items.ts): its icon is shown before the title, so the header always matches the navigation. */
  nav?: string;
  title: ReactNode;
  description?: ReactNode;
  /** The one-line description is hidden on phones to save room; set this when it carries information (the date). */
  descriptionOnPhone?: boolean;
  /** Put the description on the title's line (baseline-aligned) instead of under it. */
  inlineDescription?: boolean;
  actions?: ReactNode;
  /** A sideways swipe on the page body (phones): left = next, right = previous (a day, a month). Without it the swipe changes tab. */
  onSwipe?: (direction: SwipeDirection) => void;
  children?: ReactNode;
}) {
  const Icon = nav ? [...navLinks, ...adminLinks].find((l) => l.id === nav)?.icon : undefined;
  const hasDescriptionRowOnPhone = Boolean(description) && descriptionOnPhone && !inlineDescription;
  // v4: no frame around the page. The title sits on the page itself and the cards below are the only surfaces.
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col">
      <header
        className={`flex flex-wrap items-start justify-between gap-x-2 gap-y-2 px-1 pt-2 pb-3 sm:px-1 sm:pt-4 sm:pb-5`}
      >
        {/* The title block takes the room left beside the actions; a long description wraps under the title instead of
            pushing the actions onto a row of their own (on a phone they stayed stuck at the left). On a phone that room
            is too narrow for a shown description: the two wrappers dissolve (`contents`), so the icon, title and actions
            share one line and the description takes its own row below, over the full width. */}
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 sm:gap-3",
            hasDescriptionRowOnPhone && "max-sm:contents",
          )}
        >
          {Icon && (
            <span
              className={`bg-card text-amber flex size-10 shrink-0 items-center justify-center rounded-xl shadow-[var(--shadow-sheet)]`}
            >
              <Icon className="size-5" aria-hidden />
            </span>
          )}
          <div
            className={cn(
              inlineDescription ? "flex min-w-0 flex-wrap items-baseline gap-x-2" : "min-w-0",
              hasDescriptionRowOnPhone && "max-sm:contents",
            )}
          >
            <h1
              className={cn(
                "text-[clamp(1.375rem,6.5vw,2.25rem)] leading-10 font-semibold",
                hasDescriptionRowOnPhone && "max-sm:min-w-0 max-sm:flex-1",
              )}
            >
              {title}
            </h1>
            {description && (
              <p
                className={cn(
                  "text-foreground/75 text-sm",
                  inlineDescription && "sm:shrink-0",
                  !descriptionOnPhone && "max-sm:hidden",
                  hasDescriptionRowOnPhone && "max-sm:order-last max-sm:basis-full",
                )}
              >
                {description}
              </p>
            )}
          </div>
        </div>
        {actions}
      </header>
      {onSwipe ? (
        <SwipeArea onSwipe={onSwipe} className="flex flex-1 flex-col gap-3 sm:gap-5">
          {children}
        </SwipeArea>
      ) : (
        <div className="flex flex-col gap-3 sm:gap-5">{children}</div>
      )}
    </div>
  );
}
