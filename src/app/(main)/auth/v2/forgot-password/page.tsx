import type { Metadata } from "next";

import { ForgotPasswordForm } from "../../_components/forgot-password-form";

export const metadata: Metadata = { title: "Forgot password · UseHourly" };

export default function ForgotPasswordPage() {
  return (
    <div className="bg-card relative mx-auto flex w-full flex-col justify-center space-y-6 rounded-3xl border p-6 shadow-[var(--shadow-sheet)] sm:w-[420px] sm:p-8">
      <div className="space-y-2 text-center">
        <h1 className="font-display text-4xl font-bold">Forgot your password?</h1>
        <p className="text-muted-foreground text-sm">Enter your email and we will send you a link.</p>
      </div>
      <ForgotPasswordForm />
    </div>
  );
}
