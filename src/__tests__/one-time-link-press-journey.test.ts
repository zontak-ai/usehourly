import { isValidElement, type ReactElement, type ReactNode } from "react";

import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ResetPasswordForm } from "@/app/(main)/reset-password/reset-password-form";
import { JoinView } from "@/app/(main)/team/join/[token]/join-view";
import { ApproveForm } from "@/app/(main)/timesheet/[token]/_components/approve-form";
import { VerifyEmail } from "@/app/(main)/verify-email/verify-email";

import { screen } from "./helpers/drawn-screen";
import { stubFormFields } from "./helpers/form-fields";
import { mount } from "./helpers/hook-runtime";

/**
 * The four pages that use up a one-time link, with two presses in the same moment (issue 1329). The components run on
 * the small stand-in for React's hooks, over a stand-in for the tRPC client whose `isPending` stays false: no button
 * is drawn as off in between, as when the second press lands before the next render.
 */

const USED = "This link has expired or was already used. Please request a new one.";
const CHANGED = "Your password is changed, and you were signed out everywhere. Log in with the new one.";
const PASSWORD = "long enough password";

const api = vi.hoisted(() => ({
  /** The mutations sent, in order. */
  sent: [] as [string, unknown][],
  /** The server lets one call use the link; this makes it refuse every call. */
  isRefusing: false,
  isUsed: false,
  /** What every mutation reports as `isSuccess`. */
  isSuccess: false,
  refreshes: 0,
}));

vi.mock("react", async (real) => ({
  ...(await real<object>()),
  ...(await import("./helpers/hook-runtime")).hookRuntime,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("next/link", () => ({ default: "a" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => void api.refreshes++ }) }));
vi.mock("@/components/use-is-hydrated", () => ({ useIsHydrated: () => true }));
vi.mock("@/lib/sign-out", () => ({ signOutOfDevice: vi.fn() }));
vi.mock("@/lib/trpc", () => {
  const procedure = (name: string) => ({
    useQuery: () => ({ isLoading: false, error: null, data: { email: "sam@x.invalid" } }),
    useMutation: () => ({
      isPending: false,
      isSuccess: api.isSuccess,
      error: null,
      mutateAsync: async (input: unknown) => {
        api.sent.push([name, input]);
        if (api.isRefusing || api.isUsed) throw new Error(USED);
        api.isUsed = true;
        return { ok: true, ownerName: "Dana" };
      },
    }),
  });
  const router = (name: string) => new Proxy({}, { get: (_, key) => procedure(`${name}.${String(key)}`) });
  return { trpc: new Proxy({}, { get: (_, key) => router(String(key)) }) };
});

beforeEach(() => {
  vi.clearAllMocks();
  stubFormFields();
  Object.assign(api, { sent: [], isRefusing: false, isUsed: false, isSuccess: false, refreshes: 0 });
});
afterEach(() => vi.unstubAllGlobals());

type Props = {
  children?: ReactNode;
  onSubmit?: (e: unknown) => Promise<void>;
  onClick?: () => Promise<void>;
  onPick?: (isStartClean: boolean) => void;
};

/** The elements a component returned, without drawing the components among them. */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}

/** Takes the form's `onSubmit` as it is now; each call of the result is one press with these fields filled in. */
function presses(view: { readonly value: ReactNode }, fields: Record<string, string> = {}) {
  const onSubmit = elements(view.value).find((e) => e.type === "form")?.props.onSubmit;
  if (!onSubmit) throw new Error("No form is shown");
  return () => onSubmit({ preventDefault: () => undefined, currentTarget: Object.entries(fields) });
}

const resetPage = (offersStartClean = false) => mount(ResetPasswordForm, { token: "t", offersStartClean });
const bothBoxes = { password: PASSWORD, again: PASSWORD };

describe("Save new password, pressed twice", () => {
  it("#1329: sends the link once and shows only the success message", async () => {
    const view = resetPage();
    const press = presses(view, bothBoxes);
    await Promise.all([press(), press()]);
    expect(api.sent).toEqual([["account.resetPassword", { token: "t", newPassword: PASSWORD }]]);
    expect(screen(view).text()).toContain(CHANGED);
    expect(toast.error).not.toHaveBeenCalled();

    await press(); // taken before the success
    expect(api.sent).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("with Start clean picked, asks for it once", async () => {
    const view = resetPage(true);
    elements(view.value)
      .find((e) => e.props.onPick)
      ?.props.onPick?.(true);
    const press = presses(view, bothBoxes);
    await Promise.all([press(), press()]);
    expect(api.sent).toEqual([["account.resetPassword", { token: "t", newPassword: PASSWORD, startClean: true }]]);
  });

  it("on a refused link shows one error, and the next press sends again", async () => {
    api.isRefusing = true;
    const press = presses(resetPage(), bothBoxes);
    await Promise.all([press(), press()]);
    expect(api.sent).toHaveLength(1);
    expect(vi.mocked(toast.error).mock.calls).toEqual([[USED]]);

    await press();
    expect(api.sent).toHaveLength(2);
  });

  it("two different passwords send nothing and do not block the next press", async () => {
    const view = resetPage();
    await presses(view, { password: PASSWORD, again: `${PASSWORD}-typo` })();
    expect(api.sent).toEqual([]);
    await presses(view, bothBoxes)();
    expect(api.sent).toHaveLength(1);
  });
});

const confirmPage = (needsPassword: boolean) => mount(VerifyEmail, { token: "t", needsPassword });

function joinPresses() {
  const view = mount(JoinView, { token: "t" });
  const join = elements(view.value).find((e) => e.props.children === "Join the team")?.props.onClick;
  if (!join) throw new Error("No button to join is shown");
  return join;
}

describe.each([
  {
    page: "Confirm my email",
    open: () => presses(confirmPage(false)),
    sent: ["account.verifyEmail", { token: "t", newPassword: undefined }],
  },
  {
    page: "Save password and confirm",
    open: () => presses(confirmPage(true), bothBoxes),
    sent: ["account.verifyEmail", { token: "t", newPassword: PASSWORD }],
  },
  { page: "Join the team", open: joinPresses, sent: ["member.accept", { token: "t" }] },
  {
    page: "Approve these hours",
    open: () => presses(mount(ApproveForm, { token: "t" })),
    sent: ["timesheetShare.approve", { token: "t", name: "", note: "" }],
  },
])("$page, pressed twice", ({ open, sent }) => {
  it("sends the link once, also when pressed again after the success", async () => {
    const press = open();
    await Promise.all([press(), press()]);
    await press();
    expect(api.sent).toEqual([sent]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("sends again after a failure", async () => {
    api.isRefusing = true;
    const press = open();
    await Promise.all([press(), press()]);
    expect(api.sent).toEqual([sent]);
    await press();
    expect(api.sent).toEqual([sent, sent]);
  });
});

describe("after the answer", () => {
  it("the confirm page is read again after a failure only", async () => {
    api.isRefusing = true;
    await presses(confirmPage(false))();
    expect(api.refreshes).toBe(1);

    api.isRefusing = false;
    await presses(confirmPage(false))();
    expect(api.sent).toHaveLength(2);
    expect(api.refreshes).toBe(1);
  });

  it("the approval button stays off until the refreshed page arrives", () => {
    api.isSuccess = true;
    const page = screen(mount(ApproveForm, { token: "t" }));
    expect(page.text()).toContain("Saving…");
    expect(() => page.press("Saving…")).toThrow("No enabled button");
  });
});
