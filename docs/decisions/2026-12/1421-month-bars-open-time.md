# A month's bar on Tax year opens that month on Time (issue 1421, 2026-12-30)

- A month with approved time is a link over its whole column to that month on Time (month view). The whole column counts because a month with only non-billable time has a bar of no height in Earned.
- A month without time is not a control.
- Time gets no new figure. The earned amount of each month is in Totals, Tax year, By month.
- The "every control" sweep no longer counts a request to `/api/usage` as the effect of a click: the page sends it by itself after it opens. The sweep counted any request after a click, so a late usage count could have passed a button that did nothing. This is the suspected cause of the earlier green nights; it was not reproduced.
