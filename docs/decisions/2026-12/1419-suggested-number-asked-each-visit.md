# New invoice asks for the suggested number on every visit (issue 1419, 2026-12-30)

- Each visit to New invoice asks the server for the suggested invoice number again (`staleTime: 0`,
  `refetchOnMount: "always"`). Until that answer is there the number counts as pending: the field stays empty and
  "Preview invoice" stays off, as issue 1368 made it. A number or a failure kept from an earlier visit does not count.
- Invalidating `invoice.nextNumber` after `invoice.create` is not enough: the old number would show first and could be
  pressed, and an invoice made by an agent or in another tab would be missed.
- A question still open when the person leaves the page is dropped (`abortOnUnmount`), so that the next visit cannot
  receive its late answer.
- The cause was read in the code (the answer was kept for one minute); it was not reproduced in a browser.
- Tests: `src/__tests__/new-invoice-drafts-journey.test.ts`, "New invoice opened again in the same session".
