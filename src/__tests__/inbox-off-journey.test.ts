import { createElement } from "react";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { MobileNav } from "@/app/(main)/dashboard/_components/header/mobile-nav";
import { SideNav } from "@/app/(main)/dashboard/_components/header/side-nav";
import InboxPage from "@/app/(main)/dashboard/inbox/page";
import { feature } from "@/lib/features";
import { allPages, matchPagesAndSettings } from "@/lib/global-search";
import { navLinks } from "@/navigation/sidebar/sidebar-items";

const readDrafts = vi.hoisted(() => vi.fn(() => ({ data: undefined })));

vi.mock("next/navigation", async (orig) => ({
  ...(await orig<typeof import("next/navigation")>()),
  usePathname: () => "/dashboard/month",
}));
vi.mock("@/lib/trpc", () => ({ trpc: { entry: { drafts: { useQuery: readDrafts } } } }));

/** While agentInbox is off (its real value) there is no Inbox: no page, no menu entry, no search result, no request. */
describe("Inbox while agentInbox is off", () => {
  it("the page answers not found", () => {
    expect(feature("agentInbox")).toBe(false);
    expect(() => InboxPage()).toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
  });

  it("no menu or search result names it, and the menus ask for no drafts", () => {
    const menus = [MobileNav, SideNav].map((nav) => renderToStaticMarkup(createElement(nav)));
    for (const menu of menus) {
      expect(menu).toContain("/dashboard/month");
      expect(menu).not.toContain("Inbox");
    }
    expect(readDrafts).not.toHaveBeenCalled();
    expect(navLinks.map((l) => l.id)).not.toContain("inbox");
    expect(allPages().map((p) => p.href)).not.toContain("/dashboard/inbox");
    expect(matchPagesAndSettings("inbox")).toEqual([]);
  });
});
