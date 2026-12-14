"use client";

import { useState } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { signIn } from "next-auth/react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { safeNext } from "@/lib/safe-next";
import { trpc } from "@/lib/trpc";

import { TurnstileWidget } from "./turnstile-widget";

const CAPTCHA_HINT = "Please confirm you are a person, then log in again.";

export function LoginForm() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  // Said under the password field, where the eyes are (issue 219), not only in a toast that disappears.
  const [error, setError] = useState<string | null>(null);

  // Only after the server asks for it, so a normal login page sends no extra request.
  const [needsCaptcha, setNeedsCaptcha] = useState(false);
  const [captcha, setCaptcha] = useState("");
  const check = trpc.account.signupCheck.useQuery(undefined, { enabled: needsCaptcha });
  const siteKey = check.data?.siteKey ?? null;
  const showCheck = needsCaptcha && siteKey !== null;

  function failTry(code: string | undefined) {
    if (code === "captcha") setNeedsCaptcha(true);
    setError(code === "captcha" ? CAPTCHA_HINT : "Wrong email or password.");
    // A robot-check token works once; get a fresh one for the next try.
    if (needsCaptcha || code === "captcha") {
      window.turnstile?.reset();
      setCaptcha("");
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      const res = await signIn("credentials", {
        email: String(fd.get("email")),
        password: String(fd.get("password")),
        captcha,
        redirect: false,
      });
      if (res?.error || !res?.ok) {
        failTry(res?.code);
        return;
      }
      router.replace(safeNext(new URLSearchParams(window.location.search).get("next")));
      router.refresh();
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" autoFocus required />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "login-error" : undefined}
        />
        {error && (
          <p id="login-error" role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </div>
      {showCheck && <TurnstileWidget siteKey={siteKey} onToken={setCaptcha} />}
      <Button
        type="submit"
        variant="primary"
        size="lg"
        className="h-11 text-base"
        disabled={pending || (showCheck && captcha === "")}
      >
        {pending ? "Logging in…" : "Log in"}
      </Button>
      <Link
        href="/auth/v2/forgot-password"
        prefetch={false}
        className="block py-2 text-center text-muted-foreground text-sm underline"
      >
        Forgot your password?
      </Link>
    </form>
  );
}
