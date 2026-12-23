import { notFound } from "next/navigation";

import type { Metadata } from "next";

import { feature } from "@/lib/features";

import { InboxView } from "./_components/inbox-view";

export const metadata: Metadata = { title: "Inbox · UseHourly" };

export default function InboxPage() {
  if (!feature("agentInbox")) notFound();
  return <InboxView />;
}
