import type { Metadata } from "next";

import { InboxView } from "./_components/inbox-view";

export const metadata: Metadata = { title: "Inbox · UseHourly" };

export default function InboxPage() {
  return <InboxView />;
}
