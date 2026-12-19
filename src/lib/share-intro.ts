const HOURS_ONLY = "Makes a private link to a frozen copy of these hours. Your client can print it and approve it.";
const HOURS_AND_AMOUNTS =
  "Makes a private link to a frozen copy of these hours and amounts. Your client can print it and approve it.";

/**
 * The intro line under "Send hours to a client". Returns the hours-and-amounts line when the link will carry a bill
 * (Show amounts ticked for one client), otherwise the hours-only line.
 */
export function shareIntroText({ showsAmounts }: { showsAmounts: boolean }): string {
  return showsAmounts ? HOURS_AND_AMOUNTS : HOURS_ONLY;
}
