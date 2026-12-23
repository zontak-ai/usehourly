"use client";

import { type ReactNode, useEffect, useMemo, useState } from "react";

import { useSearchParams } from "next/navigation";

import { TRPCClientError } from "@trpc/client";
import { AppWindow, TriangleAlert } from "lucide-react";

import { LogoMark } from "@/components/logo";
import { Button } from "@/components/ui/button";
import type { Access } from "@/lib/oauth";
import { trpc } from "@/lib/trpc";

const KEYS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const;

const ACCESS_OPTIONS = [
  { value: "read", label: "Read only", help: "See your clients, projects, time and invoices." },
  { value: "write", label: "Read and change", help: "Also log time, edit entries, and make or delete invoices." },
] as const;

// Sizes are in px: phones scale rem by 112.5% (globals.css).
const HEADING =
  "text-balance text-center font-semibold text-[26px] leading-tight [overflow-wrap:anywhere] max-md:text-[23px]";
const TILE = "flex size-[56px] shrink-0 items-center justify-center rounded-[16px] border bg-background";
// Button's default size has its own phone height, so both are set. A long label wraps inside the button.
const ANSWER_BUTTON = "h-[48px] w-full min-w-0 whitespace-normal text-[15px] leading-tight max-md:h-[48px]";

/** The consent screen: which app wants in, where it will be sent back to, and how much it may do. */
export function AuthorizeView() {
  // useSearchParams, not window.location: right after logging in the page opens through a client-side
  // navigation, and the browser's address is not updated yet when this first renders.
  const search = useSearchParams();
  const params = useMemo(
    () => Object.fromEntries(KEYS.flatMap((k) => (search.get(k) ? [[k, search.get(k) as string]] : []))),
    [search],
  );
  const inspect = trpc.oauth.inspect.useQuery(params, { retry: false });

  const notSignedIn = inspect.error instanceof TRPCClientError && inspect.error.data?.code === "UNAUTHORIZED";
  useEffect(() => {
    if (notSignedIn) {
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.replace(`/auth/v2/login?next=${next}`);
    }
  }, [notSignedIn]);

  // isPending, not isLoading: a paused query (no connection) has no data yet either, and the card must not be empty.
  if (inspect.isPending || notSignedIn) return <AuthorizeLoading />;
  if (inspect.error) return <Failure message={inspect.error.message} />;
  const data = inspect.data;
  if (data.kind === "fatal") return <Failure message={data.message} />;
  if (data.kind === "redirect") {
    // The app's own request was malformed. Nothing is sent anywhere until the person chooses to go back.
    return (
      <Failure message="This connection request could not be completed. The app sent something UseHourly does not accept.">
        <a
          href={data.url}
          rel="noopener noreferrer"
          className="mx-auto block w-fit max-w-full rounded-md border px-[12px] py-[8px] text-[15px] underline [overflow-wrap:anywhere]"
        >
          Go back to {data.host}
        </a>
      </Failure>
    );
  }
  return <Consent params={params} app={data} />;
}

/** The card's content while nothing is known yet; also the page's Suspense fallback, so the card keeps its height. */
export function AuthorizeLoading() {
  return (
    <StatusFrame>
      <p className="text-center text-[15px] text-muted-foreground">One moment…</p>
    </StatusFrame>
  );
}

type AppRequest = { clientName: string; email: string; redirectUri: string; requested: Access };

function Consent({ params, app }: { params: Record<string, string>; app: AppRequest }) {
  const [access, setAccess] = useState<Access | null>(null);
  // Read-only unless the person picks otherwise, whatever the app asked for.
  const chosen = access ?? "read";
  return (
    <div className="space-y-[28px]">
      <div className="space-y-[20px]">
        <ConnectionPicture />
        <div className="space-y-[8px] text-center">
          <h1 className={HEADING}>Connect {app.clientName} to UseHourly?</h1>
          <p className="text-[15px] text-muted-foreground [overflow-wrap:anywhere]">Signed in as {app.email}</p>
        </div>
      </div>
      <AccessChoice chosen={chosen} requested={app.requested} onChoose={setAccess} />
      <UncheckedAppNote redirectUri={app.redirectUri} />
      <Answer params={params} access={chosen} />
    </div>
  );
}

/** Cancel and Allow: sends the person's answer, then goes back to the app. */
function Answer({ params, access }: { params: Record<string, string>; access: Access }) {
  const decide = trpc.oauth.decide.useMutation();
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const isBusy = decide.isPending || leaving;

  async function answer(allow: boolean) {
    setProblem(null);
    try {
      const res = await decide.mutateAsync({ params, allow, access });
      setLeaving(true);
      window.location.assign(res.redirectUrl);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    }
  }

  return (
    <div className="space-y-[16px]">
      {problem && (
        <p role="alert" className="text-[15px] text-destructive [overflow-wrap:anywhere]">
          {problem}
        </p>
      )}
      <div className="grid grid-cols-2 gap-[12px]">
        <Button variant="outline" className={ANSWER_BUTTON} onClick={() => answer(false)} disabled={isBusy}>
          Cancel
        </Button>
        <Button variant="primary" className={ANSWER_BUTTON} onClick={() => answer(true)} disabled={isBusy}>
          {leaving ? "Sending you back…" : "Allow"}
        </Button>
      </div>
      <p className="text-center text-[15px] text-muted-foreground">You can turn it off any time in Account.</p>
    </div>
  );
}

/** The states without an app to show: only our own mark on top, because the app is not known. */
function StatusFrame({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-[20px]">
      <LogoMark className="mx-auto size-[56px]" />
      {children}
    </div>
  );
}

function Failure({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <StatusFrame>
      <h1 className={HEADING}>Connect an app</h1>
      <div
        role="alert"
        className="rounded-lg border border-destructive/40 bg-destructive/10 p-[16px] text-[15px] [overflow-wrap:anywhere]"
      >
        {message}
      </div>
      {children}
    </StatusFrame>
  );
}

/** Two joined tiles. The app's is always the same plain icon: it chose its own name and nobody checked it. */
function ConnectionPicture() {
  return (
    <div className="flex items-center justify-center gap-[8px]">
      <span className={TILE} aria-hidden="true">
        <AppWindow className="size-[28px] text-muted-foreground" />
      </span>
      <span className="w-[40px] border-[var(--control-edge)] border-t-2 border-dotted" aria-hidden="true" />
      <span className={TILE}>
        <LogoMark className="size-[36px]" />
      </span>
    </div>
  );
}

function AccessChoice({
  chosen,
  requested,
  onChoose,
}: {
  chosen: Access;
  requested: Access;
  onChoose: (access: Access) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-[12px] font-semibold text-[15px]">What may it do?</legend>
      <div className="space-y-[12px]">
        {ACCESS_OPTIONS.map(({ value, label, help }) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-[12px] rounded-lg border border-[var(--control-edge)] p-[16px] text-[15px] has-[:checked]:border-foreground has-[:checked]:bg-accent has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
          >
            <input
              type="radio"
              name="access"
              className="dark:scheme-dark mt-[3px] size-[16px] shrink-0 accent-foreground outline-none"
              checked={chosen === value}
              onChange={() => onChoose(value)}
            />
            <span className="min-w-0">
              <span className="block font-medium">{label}</span>
              <span className="block text-muted-foreground">{help}</span>
              {value === "write" && requested === "write" && (
                <span className="block text-muted-foreground">The app asked for this.</span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The one warning. The full address is always shown, never shortened: it is the only checked fact about the app. */
function UncheckedAppNote({ redirectUri }: { redirectUri: string }) {
  return (
    <div className="flex items-start gap-[12px] border-t pt-[24px] text-[15px]">
      <TriangleAlert className="mt-[2px] size-[20px] shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-[4px]">
        <p className="font-semibold">Did you just start this yourself?</p>
        <p className="text-muted-foreground">
          We haven't checked this app, and it chose its own name. If you allow it, you go back to
        </p>
        <code className="block break-all">{redirectUri}</code>
      </div>
    </div>
  );
}
