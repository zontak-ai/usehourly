# Clients

- **Clients (split view with a bill bar, 2026-10-23, issue 238; replaces the card-per-client page):** ONE card split in two (`SplitView`: a 17rem list, 20rem from 1280px; a long name takes a second line, never an ellipsis after one).

- **Left, the list:** a search, then "To bill · N" (clients with billable time not invoiced yet, most money first, each with its amount in its own currency) and "All billed up · N" (time this month first, then the quiet ones); one row per client: the tinted `ClientInitial` (the name's first whole character, so an emoji stays whole), the name, and "h:mm this month" or "quiet for N weeks" / "No time yet".

- **Right, the chosen client's profile:** initial, name, "email · usually $95.00/h", ··· (Billing details, Archive client); three calm figures of equal weight (`ROW_FIGURE`, no amber: Not invoiced, This month, All time); flat underline tabs Projects · N (rows: dot, name, rate, this month, all time, one Edit; "Add a project" under them), Time (this month's entries), Invoices, Billing details. A long one-word name wraps in the profile's sentences.

- **The bill bar** is pinned (sticky) to the foot of the profile while the client has time to bill: "$1,072.50 not invoiced" and "11:30 h from Oct 9 to Oct 22 · oldest day 14 days ago", with **Make invoice** (the page's one solid button; it steps down to an outline while a form with its own Save is open) at its right end; no bar when the client is all billed up.

- **Hours without a rate (2026-12-30, issue 1322):** billable, confirmed time on a project without an hourly rate and on no invoice also puts the client under "To bill", after the clients with money (most hours first, then by name). The row shows the hours over "no rate", or "+ 2:00 no rate" under the amount; the Not invoiced figure shows "2:00" over "with no rate", or the money over "+ 2:00 with no rate" (the small line wraps). Under the figures one outline button, "Set a rate for <project>", opens that project's edit form (for an archived project the link "Set a rate on a new invoice"); it is hidden while a form is open. The bill bar shows only when there is money to bill.

- **Every client has its own address** (`/dashboard/clients/<id>`): a wide screen (from 768px) shows the list beside the profile and opens the top of the list when the address names no client; a phone shows the list and the profile as two screens ("‹ All clients" goes back) and the bill bar sits just above the bottom tab bar. No logos on this page (logos are for invoices).

- **Drafts (issue 1334):** This month and All time count approved time only. "+ h:mm waiting", a link to the Inbox, stands under the client's row in the list, under the This month figure, under a project's month hours and after the Time tab's "This month" line, whose list shows the drafts with their Draft mark. A month with only drafts reads "0:00 this month", never quiet.
