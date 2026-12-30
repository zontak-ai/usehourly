# Preview invoice waits for the suggested number (issue 1368, 2026-12-30)

- Preview invoice is off while the suggested number is on its way. It is on when the suggestion failed, when a number was typed, and when the person cleared the number.
- The total can show before the number: the entries, the clients, the account and the unbilled figures can already be in the browser, while `invoice.nextNumber` still has to be fetched.
- A press in that gap was lost. The number field is required, so the browser refused the submit, and nothing repeated the press.
- This cause of the wavering browser test `first-day-3-invoice.spec.ts` was found by reading the code. The 20 runs that the issue asks for were not made and no failure rate was measured. If the test wavers again, look for a second cause.
- Tests: `new-invoice-drafts-journey.test.ts`.
