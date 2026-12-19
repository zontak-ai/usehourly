import { logError, logWarn } from "@/lib/log";

/**
 * Auth.js error types caused by the visitor's request, not by our server: an unknown /api/auth action,
 * a GET to the credentials callback, or an OAuth callback without its PKCE cookie. Auth.js already
 * redirects these to the login page, so they log as warnings.
 */
const REFUSED_REQUEST_TYPES: readonly string[] = ["UnknownAction", "InvalidProvider", "InvalidCheck"];

/** Reads the Auth.js error `type`; production minifies class names, so `name` cannot be trusted. */
function authErrorType(error: unknown): string | undefined {
  const type = (error as { type?: unknown } | null | undefined)?.type;
  return typeof type === "string" ? type : undefined;
}

/**
 * Auth.js logger that writes structured lines through src/lib/log.ts instead of its prose `[auth][error]` output.
 * Only `error` is replaced; Auth.js keeps its own `warn` and `debug`. Never logs the request URL, headers or cookies.
 */
export const authLogger = {
  /** Logs a refused request as `auth_request_refused` (warn) and any other Auth.js error as `auth_failed`. */
  error(error: Error): void {
    const type = authErrorType(error);
    if (type !== undefined && REFUSED_REQUEST_TYPES.includes(type)) {
      logWarn("auth_request_refused", { type, message: error.message });
      return;
    }
    logError("auth_failed", error, type === undefined ? {} : { type });
  },
};
