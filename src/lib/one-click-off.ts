type SignedTurnOffOptions = {
  /** Query param that carries the value the token signs: `u` (user id) or `e` (email). */
  param: "u" | "e";
  verify: (secret: string, value: string, token: string) => Promise<boolean>;
  turnOff: (value: string) => Promise<void>;
  /** The confirmation page the footer-link button returns to. */
  donePath: string;
};

/**
 * Runs the steps every signed turn-off link shares: check the token, turn the thing off, then answer.
 * Answers 400 with a JSON error for a bad token (and turns nothing off), 303 to `<donePath>?done=1` when the
 * page's button posted the form, and a plain 200 `{ ok: true }` for a mail program's one-click post.
 */
export async function handleSignedTurnOff(req: Request, options: SignedTurnOffOptions): Promise<Response> {
  const url = new URL(req.url);
  const value = url.searchParams.get(options.param) ?? "";
  const token = url.searchParams.get("t") ?? "";
  if (!(await options.verify(process.env.AUTH_SECRET ?? "", value, token))) {
    return new Response(JSON.stringify({ error: "This link isn't valid." }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }
  await options.turnOff(value);
  // The form is read last: a one-click post from a mail program is not a form and must still answer 200.
  const form = (await req.formData().catch(() => null))?.get("page");
  if (form) return Response.redirect(new URL(`${options.donePath}?done=1`, url), 303);
  return Response.json({ ok: true });
}

/** Next.js passes a repeated query key as an array; a turn-off link never repeats one, so it counts as missing (""). */
export const singleParam = (value: string | string[] | undefined): string => (typeof value === "string" ? value : "");

/** The 405 answer for GET: mail programs and link scanners open links with GET and must not turn anything off. */
export const refuseGet = () => new Response(null, { status: 405, headers: { allow: "POST" } });

/** The List-Unsubscribe header pair that makes a mail program's unsubscribe button post to `oneClickUrl`. */
export function oneClickUnsubscribeHeaders(oneClickUrl: string) {
  return {
    "List-Unsubscribe": `<${oneClickUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
