// The app's screens in the promotional pictures: [file name, address]. The file names stay when a page's label changes,
// because the README, the store listing and the home page name them.
export const SCREENS = [
  ["1-month", "/dashboard/month"], // the Time page; today's day is open, filled by fillToday
  ["2-invoices", "/dashboard/invoices"],
  ["3-clients", "/dashboard/clients"],
  ["4-year", "/dashboard/report?period=tax"], // the Totals page, its Tax year view
  ["5-inbox", "/dashboard/inbox"], // last: fillInbox signs in as another account
];
