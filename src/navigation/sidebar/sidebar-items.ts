import {
  Activity,
  BarChart3,
  Bot,
  CalendarRange,
  CircleHelp,
  FileText,
  Inbox,
  type LucideIcon,
  UserRound,
  Users,
  UsersRound,
} from "lucide-react";

import { type Feature, feature } from "@/lib/features";

export interface NavLink {
  id: string;
  title: string;
  url: string;
  icon: LucideIcon;
  /** Rarely-used pages sit under a muted "More" heading so the daily five stand out. */
  secondary?: boolean;
  /** The switch in lib/features.ts that must be on for the page to be in the menus. */
  feature?: Feature;
}

const allNavLinks: NavLink[] = [
  { id: "inbox", title: "Inbox", url: "/dashboard/inbox", icon: Inbox },
  { id: "month", title: "Time", url: "/dashboard/month", icon: CalendarRange },
  { id: "invoices", title: "Invoices", url: "/dashboard/invoices", icon: FileText },
  { id: "clients", title: "Clients", url: "/dashboard/clients", icon: Users },
  { id: "report", title: "Totals", url: "/dashboard/report", icon: BarChart3 },
  { id: "team", title: "Team", url: "/dashboard/team", icon: UsersRound, secondary: true, feature: "team" },
  { id: "agents", title: "Agents", url: "/dashboard/agents", icon: Bot, secondary: true },
  { id: "account", title: "Account", url: "/dashboard/account", icon: UserRound, secondary: true },
  { id: "help", title: "Help", url: "/help", icon: CircleHelp, secondary: true },
];

/** The pages in the menus. A page of a hidden feature is left out (lib/features.ts). */
export const navLinks: NavLink[] = allNavLinks.filter((l) => !l.feature || feature(l.feature));

/** Shown only to the site owner (see lib/admin.ts). */
export const adminLinks: NavLink[] = [
  { id: "insights", title: "Insights", url: "/dashboard/insights", icon: Activity, secondary: true },
];
