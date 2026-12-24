import { CircleHelp } from "lucide-react";

/**
 * A small "?" that opens its answer on the Help page in a new tab (so a form being filled in is not lost). Put it next to a setting
 * that is easy to misunderstand. `topic` must be an answer id (content/help): a test checks every one used in the app exists.
 */
export function GuideLink({ topic, label }: { topic: string; label: string }) {
  return (
    <a
      href={`/help?a=${topic}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Help: ${label}`}
      title={`Help: ${label}`}
      className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-6 shrink-0 items-center justify-center rounded-full"
    >
      <CircleHelp className="size-4" aria-hidden />
    </a>
  );
}
