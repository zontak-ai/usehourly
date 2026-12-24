/**
 * The landing page's schema.org description, for search engines. Its own module so the test fixture
 * (src/__tests__/fixtures/landing-page.ts) can hash the exact text the page ships (a Next.js page file may only export what Next.js reads).
 */
export const LANDING_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "UseHourly",
  url: "https://usehourly.app",
  description:
    "Your agent keeps your timesheet. You say yes. Claude, ChatGPT, Cursor or any MCP agent drafts your time, with proof when it has any, and you approve it in the Inbox. Or type it yourself: 1.5, Enter, done.",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  featureList: [
    "MCP server: your AI agent drafts your time, builds timesheets and prepares invoices",
    "Inbox: check each draft, with its proof when it has any, and approve it",
    "Quick daily time entry, with a timer when you want one",
    "Weekly timesheet that shows the gaps, and a month calendar you can drag entries across",
    "Invoices as PDF or as a private link, with paid, waiting and late at a glance",
    "Each client's month in hours and money, and one tap to make the invoice",
    "Year summary for taxes and Excel export",
    "Works offline and installs like an app",
    "Export all your data, or delete it",
  ],
};
