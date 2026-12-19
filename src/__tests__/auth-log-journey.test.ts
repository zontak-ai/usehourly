import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import authConfig from "@/lib/auth.config";

/** An error shaped the way Auth.js builds them: the class's `type` string sits on the instance. */
function authError(type: string, message: string, extra: { name?: string; cause?: unknown } = {}): Error {
  const error = Object.assign(new Error(message, { cause: extra.cause }), { type });
  if (extra.name) error.name = extra.name;
  return error;
}

describe("Auth.js errors go out as one structured log line", () => {
  let consoleError: MockInstance<typeof console.error>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => {
    consoleError.mockRestore();
  });

  function loggedLine(): Record<string, unknown> {
    expect(consoleError).toHaveBeenCalledTimes(1);
    const [line] = consoleError.mock.calls[0] as [string];
    return JSON.parse(line) as Record<string, unknown>;
  }

  it("an unknown /api/auth action is logged as one warn line", () => {
    const err = Object.assign(new Error("Unsupported action. Read more at https://errors.authjs.dev#unknownaction"), {
      type: "UnknownAction",
    });
    authConfig.logger.error(err);
    const line = loggedLine();
    expect(line.level).toBe("warn");
    expect(line.event).toBe("auth_request_refused");
    expect(line.type).toBe("UnknownAction");
  });

  it("a GET to the credentials callback is logged as a refused request", () => {
    authConfig.logger.error(authError("InvalidProvider", "Callback for provider type (credentials) is not supported"));
    const line = loggedLine();
    expect(line.level).toBe("warn");
    expect(line.event).toBe("auth_request_refused");
    expect(line.type).toBe("InvalidProvider");
    expect(line.message).toBe("Callback for provider type (credentials) is not supported");
  });

  it("an OAuth callback with no PKCE cookie is logged as a refused request", () => {
    authConfig.logger.error(authError("InvalidCheck", "pkceCodeVerifier value could not be parsed"));
    const line = loggedLine();
    expect(line.level).toBe("warn");
    expect(line.event).toBe("auth_request_refused");
    expect(line.type).toBe("InvalidCheck");
    expect(line.message).toBe("pkceCodeVerifier value could not be parsed");
  });

  it("a broken OAuth callback stays an error and keeps its cause", () => {
    const cause = new Error('response parameter "iss" (issuer) missing');
    authConfig.logger.error(authError("CallbackRouteError", "Read more at https://errors.authjs.dev", { cause }));
    const line = loggedLine();
    expect(line.level).toBe("error");
    expect(line.event).toBe("auth_failed");
    expect(line.type).toBe("CallbackRouteError");
    const error = line.error as { cause?: { message?: string } };
    expect(error.cause?.message).toBe('response parameter "iss" (issuer) missing');
  });

  it("an error with no type is logged as auth_failed without a type key", () => {
    authConfig.logger.error(new Error("boom"));
    const line = loggedLine();
    expect(line.level).toBe("error");
    expect(line.event).toBe("auth_failed");
    expect((line.error as { message?: string }).message).toBe("boom");
    expect(line).not.toHaveProperty("type");
  });

  it("a minified class name does not change the result", () => {
    authConfig.logger.error(authError("UnknownAction", "Unsupported action", { name: "n5" }));
    const line = loggedLine();
    expect(line.level).toBe("warn");
    expect(line.event).toBe("auth_request_refused");
    expect(line.type).toBe("UnknownAction");
  });
});
