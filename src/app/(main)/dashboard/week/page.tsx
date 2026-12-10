import { redirect } from "next/navigation";

import { monthAddressFor } from "@/lib/old-day-pages";

/** The old Week page: Month shows the week's days and totals now (issue 676); its Monday opens. */
export default async function WeekPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; project?: string }>;
}) {
  redirect(monthAddressFor("week", await searchParams));
}
