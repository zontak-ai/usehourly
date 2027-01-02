# Account

- **Account (split view, 2026-10-24, issue 283, experiment):** the Clients split view (`SplitView`, `SplitRow` in `components/split-view.tsx`): the sections as rows on the left (a tile, the name, one status line), Support as a quiet last row that opens the donation page; the chosen section on the right, its name as the heading. The list is 17rem, and 20rem from 1280px.

- Above it, while a setup step is open, the checklist card: its bar with the figure ("1/2") beside it, never on it (below 1024px above the steps). The section is in the address (`#data`); a phone shows the list, then the section with "‹ Account". Where this line and the tabs line below disagree, this line wins while the experiment is on.

- **Account (tabs, 2026-10-22):** one page card with TABS, one section open at a time: Your account, Invoices, Your data, API tokens & AI (which since issue 880 only links to Agents) (`account-tabs.tsx`; the open tab is in the address, `#data`, so a link or reload keeps it; arrow keys move along the tabs). Wide screens: underline tabs. Phones: four tiles in one row, an icon over a short label, so nothing scrolls sideways or hides.

- **Forms: one field width** (`max-w-md`, 28rem) and one look: every drop-down is a `NativeSelect` (`components/ui/native-select.tsx`, same height, border and text as `Input`), never a hand-styled `<select>`; a button goes under its field. The donation is not a tab: one slim "UseHourly is free… Support" line under the tabs (`SupportHourly variant="line"`).

- **Import (2026-10-24):** "Move here in two minutes" asks one question first ("Where is your time now?", a choice drawn like the segmented filter, 44px on a phone), then shows only that app's numbered export steps and Choose the CSV file; the preview is a few plain lines (entries and dates, new clients and projects, already here), then Import (the soft button) and a result line with a link that opens the newest imported day in Time.

- **Your data, calendar (2026-12-12):** the second card, "Turn meetings into time entries", under Download everything: the three ways to connect a calendar, all outline buttons; connected, one line (name, read date, a "Time" link) and Remove calendar / Disconnect.
