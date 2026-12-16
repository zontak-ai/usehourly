"use client"

import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"
import { Slot } from "radix-ui"

import { Spinner } from "@/components/ui/spinner"
import { useDelayedFlag } from "@/hooks/use-delayed-flag"

// A plain control sits one step above the card it is on, with an edge of at least 3:1 against that card. A pressed
// toggle (default when on, outline when off, e.g. "Add to several days") keeps a visible on state through aria-pressed.
const CONTROL_CLASS =
  "border-[var(--control-edge)] bg-[var(--control)] text-foreground hover:brightness-110 aria-pressed:border-foreground/60 aria-pressed:ring-1 aria-pressed:ring-foreground/30"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-xl border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all duration-200 outline-none select-none motion-safe:hover:-translate-y-px motion-safe:active:translate-y-0 motion-safe:active:scale-[0.97] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: CONTROL_CLASS,
        // The one main action on a screen: a solid fill in the accent colour (the plain control above is for the rest).
        primary:
          // The one solid button: the calm accent fill with white words, no gradient, glow or shine.
          "border border-transparent bg-amber-fill font-semibold text-white shadow-[0_1px_2px_rgb(0_0_0/0.12)] hover:brightness-110 focus-visible:ring-amber/40 dark:text-[var(--background)]",
        outline: CONTROL_CLASS,
        // Quick add (the minute buttons): pale blue. A pressed one gets a ring, so its size never changes.
        quick:
          "border-[var(--chip-edge)] bg-[var(--chip-bg)] text-[var(--chip-ink)] hover:brightness-110 aria-pressed:ring-2 aria-pressed:ring-[var(--chip-edge)]",
        // Cancel: a neutral grey fill and no edge, so it reads apart from both the main action and Delete.
        cancel: "border-transparent bg-[var(--cancel-bg)] text-[var(--cancel-ink)] hover:brightness-110",
        // The final, cannot-undo delete: solid red. The first Delete step is the red outline below.
        danger:
          "border-transparent bg-destructive text-white hover:brightness-110 focus-visible:ring-destructive/40 dark:text-[var(--background)]",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
        ghost:
          "hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
        destructive:
          "border-destructive bg-transparent text-destructive hover:bg-destructive/10 focus-visible:border-destructive focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default:
          "h-8 gap-1.5 px-2.5 max-md:h-10 max-md:px-3 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        xs: "h-6 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 max-md:h-9 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
        icon: "size-8 max-md:size-10",
        "icon-xs":
          "size-6 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-7 max-md:size-9 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
        "icon-lg": "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  busy = false,
  busyLabel,
  disabled,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Working (a save, an export): the button is off at once, and after SPINNER_DELAY_MS it shows the spinner. */
    busy?: boolean
    /** The spinner's name for a screen reader, e.g. "Saving". The caller keeps its own words ("Saving…"). */
    busyLabel?: string
  }) {
  const Comp = asChild ? Slot.Root : "button"
  // An icon-only button shows its name on hover (a native tooltip) unless the caller set its own title.
  const iconOnly = typeof size === "string" && size.startsWith("icon")
  const title = props.title ?? (iconOnly ? props["aria-label"] : undefined)
  // A Slot takes exactly one child, so a link styled as a button never gets the spinner.
  const showSpinner = useDelayedFlag(busy) && !asChild

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      data-busy={showSpinner || undefined}
      // The caller's own icon stays until the spinner takes its place, so a fast action never flickers or jumps.
      className={cn(buttonVariants({ variant, size, className }), "[&[data-busy]>svg]:hidden")}
      disabled={busy || disabled}
      aria-busy={busy || undefined}
      {...props}
      title={title}
    >
      {showSpinner ? (
        <>
          <Spinner size="sm" label={busyLabel} />
          {children}
        </>
      ) : (
        children
      )}
    </Comp>
  )
}

export { Button, buttonVariants }
