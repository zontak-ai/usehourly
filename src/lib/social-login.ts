/**
 * Rules for "Sign in with GitHub / Google", kept free of I/O so they can be tested one by one.
 *
 * An account is matched first by the provider's account id, then by an email address the provider
 * itself has verified. The email match is the risky part: someone could have registered a password
 * account with another person's address before that person ever came along. So a match with an
 * account whose address was never confirmed takes that account over for the provider's owner: it
 * starts clean, the old password is made unusable and every old session is signed out.
 */

export type SocialProvider = "github" | "google";
export const PROVIDERS: readonly SocialProvider[] = ["github", "google"];
/** The `auth_users` column that holds each provider's account id. */
export const PROVIDER_COLUMN = { github: "github_id", google: "google_id" } as const;

/**
 * Stored as the password hash of an account that has no password. It is not a valid bcrypt hash, so no
 * password matches it. (The text says "github" because that is what the first such accounts were; the
 * value must not change, it is already in the database.)
 */
export const NO_PASSWORD_HASH = "!github-account";

export type VerifiedEmail = { email: string; primary: boolean; verified: boolean };

/** The address to use: the primary one if the provider verified it, else any verified one. Never an unverified one. */
export function pickVerifiedEmail(emails: readonly VerifiedEmail[]): string | null {
  const verified = emails.filter((e) => e.verified && e.email.includes("@"));
  const chosen = verified.find((e) => e.primary) ?? verified[0];
  return chosen ? chosen.email.trim().toLowerCase() : null;
}

export type Known = {
  id: string;
  email_verified_at: Date | null;
  is_demo: boolean;
  /** The id already linked for this same provider, if any. */
  linkedId: string | null;
  /** True when the account can sign in with a password (someone chose one, whoever that was). */
  has_password: boolean;
};

export type SocialDecision =
  | { action: "sign-in"; userId: string }
  | { action: "link"; userId: string }
  | { action: "take-over"; userId: string } // an account with a password: the password is cleared
  | { action: "create" }
  | { action: "refuse"; reason: "other-account" | "no-verified-email" };

export function decideSocialSignIn(input: {
  providerId: string;
  verifiedEmail: string | null;
  byProviderId: Known | null;
  byEmail: Known | null;
}): SocialDecision {
  if (input.byProviderId) return { action: "sign-in", userId: input.byProviderId.id };
  if (!input.verifiedEmail) return { action: "refuse", reason: "no-verified-email" };
  const known = input.byEmail;
  if (!known) return { action: "create" };
  if (known.linkedId && known.linkedId !== input.providerId) return { action: "refuse", reason: "other-account" };
  if (known.is_demo) return { action: "refuse", reason: "other-account" };
  // An account that can sign in with a password is taken over even when its address was confirmed: anyone
  // can register with someone else's address and pick the password, and a click on the confirmation
  // email (or a mail scanner opening it) would otherwise leave that password alive next to the real
  // owner's Google/GitHub sign-in. Only an account with no password (made through a provider) is
  // simply linked.
  return known.email_verified_at && !known.has_password
    ? { action: "link", userId: known.id }
    : { action: "take-over", userId: known.id };
}

/** A display name: the provider's name, else the username, else the part of the address before the @. */
export function displayNameFor(profile: { name?: string | null; login?: string | null }, email: string): string {
  const pick = profile.name?.trim() || profile.login?.trim() || email.split("@")[0];
  return pick.slice(0, 80);
}

export const SOCIAL_REFUSAL: Record<"other-account" | "no-verified-email", string> = {
  "other-account": "That email address already belongs to an account linked to a different GitHub or Google account.",
  "no-verified-email":
    "The sign-in didn't share a verified email address. Verify one with the provider, or create an account with email and password.",
};

const SIGN_IN_PROBLEMS: Record<string, string> = {
  ...SOCIAL_REFUSAL,
  limit: "Too many sign-ups from this connection. Please try again in a little while.",
};
const SIGN_IN_FALLBACK = "We couldn't sign you in. Please try again, or use your email and password.";
/** The `error` values our own sign-in callback sends with a `why`; "github" is what an older link may carry. */
const OWN_ERRORS = ["social", "github"];

/**
 * The message for a failed sign-in, read from the login page's `error` and `why` params. Returns undefined when
 * there is no `error`; any error we have no own text for (such as Auth.js's "Configuration") gets one plain sentence.
 */
export function signInProblem(params: URLSearchParams): string | undefined {
  const error = params.get("error");
  if (!error) return undefined;
  const why = params.get("why") ?? "";
  const isKnown = OWN_ERRORS.includes(error) && Object.hasOwn(SIGN_IN_PROBLEMS, why);
  return isKnown ? SIGN_IN_PROBLEMS[why] : SIGN_IN_FALLBACK;
}
