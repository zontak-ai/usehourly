# A paid date before the invoice's date is pointed out, not refused (issue 1454, 2027-01-02)

**Why.** A payment date typed with the wrong year moves the income to another tax year, and nothing said so. A date before the invoice's date can also be correct: a deposit may arrive before the invoice.

**What.** The paid panel shows a line under the date field that names the invoice's date and the year the payment will count toward. Save stays possible. The server's rule does not change.

**Guard.** `src/__tests__/wrong-year-journey.test.ts`.
