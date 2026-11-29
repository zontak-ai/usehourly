const PILL = "shrink-0 rounded-full bg-muted px-2 py-0.5 text-muted-foreground text-xs";

type BadgeEntry = {
  author?: { name: string | null } | null;
  author_id?: string | null;
  logged_by?: string | null;
  invoice_id?: string | null;
};

/** The small tags after an entry's name: the team member who typed it, the access token that logged it, "Invoiced". */
export function EntryBadges({ entry }: { entry: BadgeEntry }) {
  return (
    <>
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
