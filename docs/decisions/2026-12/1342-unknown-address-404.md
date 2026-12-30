# An unknown address is 404, signed in or not (issue 1342, 2026-12-30)

- An address that no route serves answers 404 with "Page not found." to a signed-out visitor too. Before, it led to log in, so a mistyped link looked like a locked page.
- A new page that needs a sign-in gets a line in `SIGNED_IN_ROUTES` (`lib/route-access.ts`), and `proxy-matcher.test.ts` fails without it. Until then a signed-out visitor gets 404, never the page. The list is held by hand because the proxy cannot read the app folder at run time.
- The proxy rewrites such an address to `NOT_FOUND_PATH` and does not pass it on: a route missing from the list, or a percent-encoded form of a real address, would then be served signed out.
- The 404 page links to the home page and to log in.
- Tests: `proxy-matcher.test.ts`, `route-access.test.ts`, `e2e/public.spec.ts`.
