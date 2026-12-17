import { describe, expect, it } from "vitest";

import { SOCIAL_REFUSAL, signInProblem } from "@/lib/social-login";

const FALLBACK = "We couldn't sign you in. Please try again, or use your email and password.";

/** What the login page says for the address it was opened with. */
function problemFor(query: string) {
  return signInProblem(new URLSearchParams(query));
}

describe("the login page explains a failed sign-in", () => {
  it("names the reason when our own sign-in check refused the account", () => {
    expect(problemFor("error=social&why=other-account")).toBe(
      "That email address already belongs to an account linked to a different GitHub or Google account.",
    );
    expect(problemFor("error=social&why=other-account")).toBe(SOCIAL_REFUSAL["other-account"]);
    expect(problemFor("error=social&why=no-verified-email")).toBe(
      "The sign-in didn't share a verified email address. Verify one with the provider, or create an account with email and password.",
    );
    expect(problemFor("error=social&why=no-verified-email")).toBe(SOCIAL_REFUSAL["no-verified-email"]);
  });

  it("says to wait when too many accounts were made from one connection", () => {
    expect(problemFor("error=social&why=limit")).toBe(
      "Too many sign-ups from this connection. Please try again in a little while.",
    );
  });

  it("falls back to one plain sentence for a reason it has no text for", () => {
    expect(problemFor("error=social")).toBe(FALLBACK);
    expect(problemFor("error=social&why=something-new")).toBe(FALLBACK);
    expect(problemFor("error=social&why=constructor")).toBe(FALLBACK);
    expect(problemFor("error=github")).toBe(FALLBACK);
  });

  it("gives the same sentence for an Auth.js error, such as a stale GitHub or Google callback", () => {
    expect(problemFor("error=Configuration")).toBe(FALLBACK);
    expect(problemFor("error=Configuration&why=limit")).toBe(FALLBACK);
  });

  it("says nothing when the address carries no error", () => {
    expect(problemFor("")).toBeUndefined();
    expect(problemFor("next=%2Fdashboard")).toBeUndefined();
    expect(problemFor("why=limit")).toBeUndefined();
  });
});
