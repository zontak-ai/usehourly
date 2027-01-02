# Public pages

- **Public pages** (sign-in, calculator, guide): the same cards and notices on the neutral page; the sign-in forms sit in one card. The hours calculator quotes the lines it left out, at most three, then "and N more". Under the total it lists how each line was read ("left out" when it was not), with the rules for from-to times below the list.

- **Public footer** (`components/public-footer.tsx`, issue 1337): the home page, Privacy, Terms and the free tools end in one footer with **Free tools** (to `/tools`), Help, Privacy, Terms and Log in; it is as wide as the page's text and is not printed. Sign-in, Help and the private client links have none.

- **Free tools:** `/tools` lists them, each name a link (44px high on a phone) with one line under it; every tool page has the frame of `(main)/tools/layout.tsx`. A tool's fields have visible labels and sit in one card with the live result, which follows the typing; there is no submit button, and nothing typed is sent or written to the address. In the search they are their own group, **Free tools**, under Settings, and are not listed before something is typed.
