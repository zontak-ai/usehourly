import { redirect } from "next/navigation";

import { monthAddressFor } from "@/lib/old-day-pages";

/** The old Today page: Month holds the day now (issue 676). */
export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; project?: string }>;
}) {
  redirect(monthAddressFor("today", await searchParams));
}
