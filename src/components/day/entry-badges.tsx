import Link from "next/link";

const PILL = "shrink-0 rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs";
/** At least 24px high (min-h-6), because it is pressed; the grey pills are not. */
const DRAFT_LINK =
  "inline-flex min-h-6 shrink-0 items-center rounded-full border border-tint-edge bg-tint px-2 font-medium text-foreground text-xs hover:bg-tint-hover";

type BadgeEntry = {
  /** "draft" = an assistant's time that waits for the person; anything else shows no mark. */
  state?: string;
  author?: { name: string | null } | null;
  author_id?: string | null;
  logged_by?: string | null;
  invoice_id?: string | null;
};

/**
 * The small tags after an entry's name: "Draft" (a link to the Inbox, where it is approved), the team member who typed
 * it, the access token that logged it, "Invoiced".
 */
export function EntryBadges({ entry }: { entry: BadgeEntry }) {
  return (
    <>
      {entry.state === "draft" && (
        <Link href="/dashboard/inbox" className={DRAFT_LINK} aria-label="Draft: check it in the Inbox">
          Draft
        </Link>
      )}
      {entry.author_id && <span className={PILL}>by {entry.author?.name?.trim() || "a team member"}</span>}
      {entry.logged_by && (
        <span
          className={`${PILL} max-w-[10rem] truncate`}
          title={`by ${entry.logged_by}`}
          role="img"
          aria-label={`Logged by the access token ${entry.logged_by}`}
        >
          by {entry.logged_by}
        </span>
      )}
      {entry.invoice_id && <span className={PILL}>Invoiced</span>}
    </>
  );
}
