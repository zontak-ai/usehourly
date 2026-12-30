/**
 * The app's signed tokens, made with HMAC-SHA256 from its own secret, so there is nothing extra to store or to
 * configure. Each kind signs a message with its own prefix, so one kind never passes for another:
 *  - turning the weekly reminder off for one person (in the email footer and the List-Unsubscribe header);
 *  - turning the evening email of AI-logged time off for one person;
 *  - the key the hourly cron job uses to call the app's internal reminder route;
 *  - stopping the app's emails to one recipient address;
 *  - the copy of a deleted entry, which only its owner can bring back.
 */
const encoder = new TextEncoder();

async function hmac(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
  return btoa(String.fromCharCode(...sig))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** Compares in constant time, so the check does not leak how much of a token was right. */
function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const unsubscribeToken = (secret: string, userId: string) => hmac(secret, `reminder-off:${userId}`);

export async function verifyUnsubscribeToken(secret: string, userId: string, token: string): Promise<boolean> {
  if (!secret || !userId || !token) return false;
  return sameString(await unsubscribeToken(secret, userId), token);
}

/** A signed token to turn the evening email of AI-logged time off for one person. Separate from the Friday one. */
export const agentDigestOffToken = (secret: string, userId: string) => hmac(secret, `agent-digest-off:${userId}`);

export async function verifyAgentDigestOffToken(secret: string, userId: string, token: string): Promise<boolean> {
  if (!secret || !userId || !token) return false;
  return sameString(await agentDigestOffToken(secret, userId), token);
}

export const cronToken = (secret: string) => hmac(secret, "cron:weekly-reminders");

export async function verifyCronToken(secret: string, header: string | null): Promise<boolean> {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  if (!secret || !m) return false;
  return sameString(await cronToken(secret), m[1]);
}

/** A signed "stop emailing me" token for one recipient address (an invoice email's footer link and its one-click header). */
export const stopEmailToken = (secret: string, email: string) =>
  hmac(secret, `stop-emails:${email.trim().toLowerCase()}`);

export async function verifyStopEmailToken(secret: string, email: string, token: string): Promise<boolean> {
  if (!secret || !email || !token) return false;
  return sameString(await stopEmailToken(secret, email), token);
}

/** A signature over the copy of a deleted entry, for the account that deleted it. */
export const deletedEntryToken = (secret: string, userId: string, copy: string) =>
  hmac(secret, `deleted-entry:${userId}:${copy}`);

export async function verifyDeletedEntryToken(
  secret: string,
  userId: string,
  copy: string,
  token: string,
): Promise<boolean> {
  if (!secret || !userId || !copy || !token) return false;
  return sameString(await deletedEntryToken(secret, userId, copy), token);
}
