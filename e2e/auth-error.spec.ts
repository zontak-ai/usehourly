import { expect, test } from "./helpers";

const ERROR_PAGE = "/api/auth/error?error=Configuration";
const MESSAGE = "We couldn't sign you in. Please try again, or use your email and password.";

test.describe("a failed GitHub or Google sign-in", () => {
  test("lands on the log in page with a message, not on a server error page", async ({ page, request, baseURL }) => {
    const answer = await request.get(ERROR_PAGE, { maxRedirects: 0 });
    expect(answer.status(), "status of GET /api/auth/error?error=Configuration").toBe(302);
    const target = new URL(answer.headers().location ?? "", baseURL);
    expect(target.pathname).toBe("/auth/v2/login");
    expect(target.searchParams.get("error")).toBe("Configuration");

    await page.goto(ERROR_PAGE);
    await expect(page).toHaveURL((url) => url.pathname === "/auth/v2/login");
    await expect(page.getByText(MESSAGE)).toBeVisible();
  });
});
