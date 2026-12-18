/**
 * The "Show amounts" box of the share form. A link can carry rates and a total only when it is for one client, so
 * the box is disabled until one is chosen, and ticking it warns before the link is made.
 */
export function ShareAmountsField({
  canShow,
  checked,
  onCheckedChange,
}: {
  canShow: boolean;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="grid gap-1">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          disabled={!canShow}
          onChange={(e) => onCheckedChange(e.target.checked)}
        />
        Show amounts
      </label>
      {!canShow && <p className="text-muted-foreground text-sm">Choose one client to show amounts</p>}
      {canShow && checked && <p className="text-sm">Your client will see your rates and the total.</p>}
    </div>
  );
}
