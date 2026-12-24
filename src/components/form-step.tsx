import type { ReactNode } from "react";

/** A numbered step in a long form: a mono number in an outlined disc, then the step's name, then its fields. */
export function FormStep({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display flex items-center gap-2 text-lg font-extrabold">
        <span className="text-foreground/80 ring-foreground/30 grid size-6 place-items-center rounded-full font-mono text-xs font-semibold ring-1">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}
