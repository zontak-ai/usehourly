import { expect, signUpByApi, test } from "./helpers";

const HINT = "Please confirm you are a person, then log in again.";

test.describe("log in asks for the robot check", () => {
  test("a captcha answer draws the check and the hint, and the solved token goes with the next try", async ({
    page,
    baseURL,
  }) => {
    const user = await signUpByApi(page);
    await page.context().clearCookies();

    let siteKeyCalls = 0;
    await page.route("https://challenges.cloudflare.com/turnstile/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: `window.turnstile = { render: (el, o) => { window.__rendered = (window.__rendered || 0) + 1; o.callback("e2e-token"); return "w"; }, reset() {} };`,
      }),
    );
    await page.route("**/api/trpc/account.signupCheck*", (route) => {
      siteKeyCalls += 1;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([{ result: { data: { siteKey: "e2e-site-key" } } }]),
      });
    });
    await page.route(
      "**/api/auth/callback/credentials*",
      (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ url: `${baseURL}/api/auth/error?error=CredentialsSignin&code=captcha` }),
        }),
      { times: 1 },
    );

    await page.goto("/auth/v2/login");
    await page.getByLabel("Email", { exact: true }).fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    expect(siteKeyCalls, "site key asked for before any captcha answer").toBe(0);

    const logIn = page.getByRole("button", { name: "Log in" });
    await logIn.click();

    await expect(page.getByText(HINT)).toBeVisible();
    await expect(page.getByText("Wrong email or password.")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __rendered?: number }).__rendered)).toBe(1);
    expect(siteKeyCalls).toBeGreaterThan(0);
    await expect(page).toHaveURL(/login/);
    await expect(logIn).toBeEnabled();

    const posted = page.waitForRequest(
      (r) => r.url().includes("/api/auth/callback/credentials") && r.method() === "POST",
    );
    await logIn.click();
    expect((await posted).postData() ?? "").toContain("captcha=e2e-token");
    await expect(page).not.toHaveURL(/login/);
  });
});
