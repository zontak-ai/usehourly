import { isValidElement, type ReactElement, type ReactNode } from "react";

import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LandingPage from "@/app/(landing)/page";
import { AuthSwitchLink } from "@/app/(main)/auth/_components/auth-switch-link";
import { RegisterForm } from "@/app/(main)/auth/_components/register-form";
import { SideNav } from "@/app/(main)/dashboard/_components/header/side-nav";
import { UserMenu } from "@/app/(main)/dashboard/_components/header/user-menu";
import { AccountView } from "@/app/(main)/dashboard/account/_components/account-view";
import { AgentListCard } from "@/app/(main)/dashboard/agents/_components/agent-list-card";
import { AgentsView } from "@/app/(main)/dashboard/agents/_components/agents-view";

import { sqliteWorld } from "./billed-world";
import { screen } from "./helpers/drawn-screen";
import { mount } from "./helpers/hook-runtime";
import { callToolOverHttp, rpcOverHttp } from "./helpers/mcp-http-call";

/**
 * The Agents page (issue 880) and the ways to it: from the homepage through sign-up, the menus and Account. The
 * components run on the small stand-in for React's hooks (node has no DOM), over a stand-in for the tRPC client; Turn
 * off also runs against the real procedures and MCP endpoint over a migrated SQLite. The layout is in e2e/agents.spec.ts.
 */

const LIST = "account.listApiTokens";

const api = vi.hoisted(() => ({
  /** What each query answers, by procedure; a query not named here is still loading. */
  queries: {} as Record<string, { data?: unknown; isError?: boolean }>,
  /** Answers a mutation, given what was sent. */
  answer: async (_procedure: string, _input: unknown): Promise<unknown> => ({}),
  /** What happened, in order: a mutation sent, a query loaded again. */
  calls: [] as unknown[][],
}));
const browser = vi.hoisted(() => ({
  path: "/",
  search: "",
  replaced: [] as string[],
  signInError: null as string | null,
}));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
  useContext: () => false, // SectionCard reads one context, whose default is false
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("next/font/google", () => ({ JetBrains_Mono: () => ({ variable: "", className: "" }) })); // built by Next only
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({
  usePathname: () => browser.path,
  useSearchParams: () => new URLSearchParams(browser.search),
  useRouter: () => ({ replace: (to: string) => void browser.replaced.push(to), refresh: () => undefined }),
}));
vi.mock("next-auth/react", () => ({ signIn: async () => ({ error: browser.signInError }), signOut: vi.fn() }));
vi.mock("@/components/use-location-hash", () => ({ useLocationHash: () => "ai", pushLocationHash: vi.fn() }));
vi.mock("@/components/global-search", () => ({ SearchField: () => null }));
vi.mock("@/components/install-app", () => ({ useInstallApp: () => ({ offer: null }) }));
vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: "div",
  DropdownMenuContent: "div",
  DropdownMenuItem: "div",
  DropdownMenuLabel: "div",
  DropdownMenuSeparator: "div",
  DropdownMenuTrigger: "div",
}));
vi.mock("@/lib/trpc", () => {
  const procedure = (name: string) => ({
    useQuery: () => ({
      isError: false,
      refetch: async () => void api.calls.push(["refetch", name]),
      ...api.queries[name],
    }),
    useMutation: () => ({
      isPending: false,
      mutateAsync: (input: unknown) => {
        api.calls.push([name, input]);
        return api.answer(name, input);
      },
    }),
    invalidate: async () => void api.calls.push(["invalidate", name]),
  });
  const router = (name: string) => new Proxy({}, { get: (_, key) => procedure(`${name}.${String(key)}`) });
  const routers = new Proxy({}, { get: (_, key) => router(String(key)) });
  const trpc = new Proxy({}, { get: (_, key) => (key === "useUtils" ? () => routers : router(String(key))) });
  return { trpc };
});

type Agent = Parameters<typeof AgentListCard>[0]["tokens"][number];
const agent = (over: Partial<Agent>): Agent => ({
  id: "t1",
  name: "Flow",
  prefix: "uh_4f2a",
  access: "write",
  state: "active",
  last_used_at: null,
  expires_at: null,
  draftsOnly: true,
  ...over,
});
const READER = agent({ id: "t1", name: "Reader", access: "read" });
const DRAFTER = agent({ id: "t2", name: "Drafter", last_used_at: 1_792_000_000 });
const WRITER = agent({ id: "t3", name: "Writer", draftsOnly: false });

beforeEach(() => {
  vi.clearAllMocks();
  const matchMedia = () => Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), { matchMedia, location: { origin: "https://usehourly.app" } }),
  );
  api.queries = { "account.me": { data: { is_demo: false } }, [LIST]: { data: [] } };
  api.answer = async () => ({});
  api.calls = [];
  Object.assign(browser, { path: "/", search: "", replaced: [], signInError: null });
});
afterEach(() => vi.unstubAllGlobals());

const agentsPage = () => screen(mount(AgentsView, undefined));

describe("the Agents page", () => {
  it("shows what each agent may do, its last activity and Turn off, and Drafts only on the two that write", () => {
    api.queries[LIST] = { data: [READER, DRAFTER, WRITER] };
    const rows = [READER, DRAFTER, WRITER].map((t) => screen(mount(AgentListCard, { tokens: [t] })).text());
    expect(rows[0]).toMatch(/Reader.*ActiveReadLast activity never.*Turn off$/);
    expect(rows[1]).toMatch(/Drafter.*ActiveRead and draftLast activity .*2026.*Drafts only.*Turn off$/);
    expect(rows[2]).toMatch(/Writer.*ActiveRead and writeLast activity never.*Drafts only.*Turn off$/);

    const page = agentsPage();
    for (const row of rows) expect(page.text()).toContain(row.replace("Your agents", ""));
    expect(() => page.toggle("Drafts only for Reader")).toThrow("No enabled checkbox");
    page.toggle("Drafts only for Writer");
    page.toggle("Drafts only for Drafter");
    expect(api.calls.filter(([name]) => name === "account.setDraftsOnly")).toEqual([
      ["account.setDraftsOnly", { id: "t3", draftsOnly: true }],
      ["account.setDraftsOnly", { id: "t2", draftsOnly: false }],
    ]);
  });

  it("with no agents says so and shows how to connect one; Make a token opens the form", () => {
    const page = agentsPage();
    expect(page.text()).toContain("No agents connected yet.");
    expect(page.text()).toContain("Connect an agent");
    expect(page.text()).toContain("https://usehourly.app/api/mcp");
    expect(page.text()).not.toContain("What may it do?");
    page.press("Make a token");
    expect(page.text()).toContain("What may it do?");
    expect(() => page.press("Make a token")).toThrow("No enabled button"); // it never closes: the secret shows once
  });

  it("a failed load offers a retry and never says that no agent is connected", () => {
    for (const failed of [{ isError: true }, { isError: true, data: [] }]) {
      api.queries[LIST] = failed;
      const page = agentsPage();
      expect(page.alerts()).toEqual(["Couldn't load your agents.Try again"]);
      expect(page.text()).not.toContain("No agents connected yet.");
      page.press("Try again");
      expect(api.calls.splice(0)).toEqual([["refetch", LIST]]);
    }
  });

  it("a demo account is asked to create a free account, with nothing to connect", () => {
    api.queries["account.me"] = { data: { is_demo: true } };
    const page = agentsPage();
    expect(page.text()).toContain("Create a free account first");
    expect(page.link("Create a free account")).toBe("/dashboard/account#claim");
    for (const hidden of ["Connect an agent", "Make a token", "No agents connected yet."]) {
      expect(page.text()).not.toContain(hidden);
    }
  });
});

describe("turning an agent off", () => {
  it("asks once, and Keep it sends nothing", () => {
    const card = screen(mount(AgentListCard, { tokens: [DRAFTER] }));
    card.press("Turn off Drafter");
    expect(card.text()).toContain("It stops working right away. Time it logged stays.");
    card.press("Keep it");
    expect(card.text()).not.toContain("It stops working right away.");
    expect(api.calls).toEqual([]);
  });

  it("stops its token at once, moves it to Not connected, and keeps its mark on the time it logged", async () => {
    const w = sqliteWorld();
    const made = await w.c.account.createApiToken({ name: "Flow", access: "write", expires: "never" });
    const log = { tool: "log_time", args: { project: "p1", date: "2026-10-20", minutes: 30 } };
    expect((await callToolOverHttp(w.prisma, made.token, log)).isError).toBe(false);
    api.answer = (name, input) => {
      expect(name).toBe("account.revokeApiToken");
      return w.c.account.revokeApiToken(input as { id: string });
    };

    const card = screen(mount(AgentListCard, { tokens: await w.c.account.listApiTokens() }));
    card.press("Turn off Flow");
    expect(api.calls).toEqual([]);
    card.press("Yes, turn off");
    await vi.waitFor(() => expect(api.calls.at(-1)).toEqual(["invalidate", LIST]));

    const refused = await rpcOverHttp(w.prisma, made.token, { method: "tools/list" });
    expect(refused.status).toBe(401);
    const [entry] = await w.c.entry.list({ from: "2026-10-20", to: "2026-10-20" });
    expect(entry).toMatchObject({ logged_by: "Flow", logged_by_token_id: made.id });

    const after = screen(mount(AgentListCard, { tokens: await w.c.account.listApiTokens() }));
    expect(after.text()).toMatch(/No agents connected yet\.Not connected \(1\).*Flow.*Turned off/);
    api.answer = async () => ({});
    after.press("Delete Flow"); // at once: it already stopped working
    expect(api.calls.at(-1)).toEqual(["account.deleteApiToken", { id: made.id }]);
  });

  it.each([
    {
      action: "Turn off",
      act: (card: ReturnType<typeof screen>) => {
        card.press("Turn off Drafter");
        card.press("Yes, turn off");
      },
    },
    { action: "Drafts only", act: (card: ReturnType<typeof screen>) => card.toggle("Drafts only for Drafter") },
  ])("a failed $action shows the error and loads the list again", async ({ act }) => {
    api.answer = () => Promise.reject(new Error("Token not found."));
    act(screen(mount(AgentListCard, { tokens: [DRAFTER] })));
    await vi.waitFor(() => expect(api.calls.at(-1)).toEqual(["invalidate", LIST]));
    expect(toast.error).toHaveBeenCalledWith("Token not found.");
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("the ways to the Agents page", () => {
  it("the homepage button leads to sign-up, and on to Agents", () => {
    const elements = (node: ReactNode): ReactElement<{ href?: string; children?: ReactNode }>[] => {
      if (Array.isArray(node)) return node.flatMap(elements);
      if (!isValidElement<{ children?: ReactNode }>(node)) return [];
      return [node, ...elements(node.props.children)];
    };
    const links = elements(LandingPage()).filter((e) => e.props.children === "Connect your agent" && e.props.href);
    expect(links.map((e) => e.props.href)).toEqual(["/auth/v2/register?next=%2Fdashboard%2Fagents"]);
  });

  /** Fills in the sign-up form at this address and sends it; returns where the person goes. */
  async function signUpAt(search: string) {
    const Real = FormData;
    // A form's fields, given as pairs: node's own FormData reads no form.
    vi.stubGlobal(
      "FormData",
      class extends Real {
        constructor(fields: [string, string][]) {
          super();
          for (const [name, value] of fields) this.set(name, value);
        }
      },
    );
    vi.stubGlobal("window", { location: { search } });
    const form = mount(RegisterForm, undefined).value as ReactElement<{ onSubmit: (e: unknown) => Promise<void> }>;
    const fields = Object.entries({ name: "Sam", email: "sam@x.invalid", password: "long enough" });
    await form.props.onSubmit({ preventDefault: () => undefined, currentTarget: fields });
    return browser.replaced;
  }

  it.each([
    { search: "?next=/dashboard/agents", to: "/dashboard/agents" },
    { search: "", to: "/dashboard/month" },
    { search: "?next=//evil.example", to: "/dashboard/month" },
    { search: "?next=/%5Cevil.example", to: "/dashboard/month" },
    { search: "?next=https://evil.example", to: "/dashboard/month" },
  ])("signing up at '$search' goes to $to", async ({ search, to }) => {
    expect(await signUpAt(search)).toEqual([to]);
  });

  it("a failed automatic login keeps where the person was going", async () => {
    browser.signInError = "CredentialsSignin";
    expect(await signUpAt("?next=/dashboard/agents")).toEqual(["/auth/v2/login?next=/dashboard/agents"]);
  });

  it.each([
    { path: "/auth/v2/login", label: "Create an account", other: "/auth/v2/register" },
    { path: "/auth/v2/register", label: "Log in", other: "/auth/v2/login" },
  ])("the link at $path keeps a safe next and drops an unsafe one", ({ path, label, other }) => {
    const hrefWith = (search: string) => {
      Object.assign(browser, { path, search });
      return screen(mount(AuthSwitchLink, undefined)).link(label);
    };
    expect(hrefWith("?next=/dashboard/agents")).toBe(`${other}?next=%2Fdashboard%2Fagents`);
    expect(hrefWith("?next=//evil.example")).toBe(other);
    expect(hrefWith("")).toBe(other);
  });

  it("the account menu and the side menu have Agents", () => {
    const user = { name: "Sam", email: "sam@x.invalid", avatar: null };
    expect(screen(mount(UserMenu, { user })).link("Agents")).toBe("/dashboard/agents");
    expect(screen(mount(SideNav, {})).link("Agents")).toBe("/dashboard/agents");
  });

  it("Account > API tokens & AI only links to it", () => {
    api.queries[LIST] = { data: [DRAFTER] };
    const page = screen(mount(AccountView, undefined));
    expect(page.link("Open Agents")).toBe("/dashboard/agents");
    for (const gone of ["Drafter", "Which assistant do you use?", "What may it do?"]) {
      expect(page.text()).not.toContain(gone);
    }
  });
});
