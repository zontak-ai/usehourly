/**
 * The small tools anyone may use without an account: what the list page, the search and the sitemap say about each. A new
 * tool also needs its address in `lib/route-access.ts`, which keeps its own list on purpose.
 */
export const FREE_TOOLS = [
  {
    name: "Hours calculator",
    href: "/tools/hours-calculator",
    summary: "Add up times and get the total in hours and decimal hours, with an amount.",
    keywords: "add sum total decimal timecard",
  },
  {
    name: "Time between two times",
    href: "/tools/time-between",
    summary: "From a start to an end, in hours and minutes and in decimal hours.",
    keywords: "duration difference start end",
  },
  {
    name: "Minutes to decimal hours",
    href: "/tools/minutes-to-decimal",
    summary: "Turn any number of minutes into decimal hours, or read them off a table.",
    keywords: "convert converter conversion table",
  },
  {
    name: "Time in another time zone",
    href: "/tools/time-zone",
    summary: "See what a time in one zone is in another, with summer time.",
    keywords: "timezone converter utc offset world clock",
  },
] as const;
