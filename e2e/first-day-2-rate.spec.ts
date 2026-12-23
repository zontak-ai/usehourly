import { FEATURES } from "../src/lib/features";
import { clearMail, expect, gotoClient, linkIn, mailTo, seedFirstDay, test } from "./helpers";

/**
 * A new freelancer's first day, part 2 of 4: with 3 hours logged and no rate yet, an invoice is blocked and the rate is
 * set right there (issue 431), Clients shows it and its edit form keeps it (and sets a budget), the email address is
 * confirmed from the mail, and each page is named like its menu entry. It starts from part 1's end state, made through
 * the API (issue 331), but with the first-run rate left blank.
 */
test("a new freelancer's first day: rate", async ({ page, shot, audit, isPhone }) => {
  const { user } = await seedFirstDay(page, { rate: 0, minutes: [120, 60] });

  await test.step("a first-run rate left blank shows on Clients as missing, not silent", async () => {
    await gotoClient(page, "Acme Studio");
    await expect(page.getByText("No hourly rate yet")).toBeVisible();
    await shot("my-work-before");
  });

  await test.step("an invoice at a $0 rate is blocked, and the rate is set on the invoice screen", async () => {
    await page.goto("/dashboard/invoices/new");
    await expect(page.getByText(/would be \$0\.00/)).toBeVisible();
    const create = page.getByRole("button", { name: "Preview invoice" });
    await expect(create).toBeDisabled();
    // The second way out stays: the link inside the warning itself, not the Clients tab in the menu.
    const wayOut = page.getByText(/would be \$0\.00/).getByRole("link", { name: "Clients" });
    await expect(wayOut).toHaveAttribute("href", "/dashboard/clients");
    await shot("invoice-blocked-at-zero");
    await audit("invoice at a $0 rate");

    await page.getByLabel("Rate per hour for General").fill("60");
    await page.getByRole("button", { name: "Save the rate for General" }).click();
    await expect(page.getByText("$180.00").first()).toBeVisible(); // 3 h × $60.00, without leaving the page
    await expect(page.getByText(/would be \$0\.00/)).toHaveCount(0);
    await expect(page.getByLabel("Rate per hour for General")).toHaveCount(0); // the row goes once the rate is set
    await expect(create).toBeEnabled();
    await expect(page).toHaveURL(/invoices\/new/);
    await shot("invoice-rate-set-here");
  });

  await test.step("Clients shows the rate set on the invoice screen, and its edit form keeps it", async () => {
    await gotoClient(page, "Acme Studio"); // the split view: on a phone the client is picked from the list first
    await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();
    await expect(page.getByText("$60.00/h").first()).toBeVisible();
    await expect(page.getByText("No hourly rate yet")).toHaveCount(0);
    await page.getByRole("button", { name: "Edit General" }).click();
    await expect(page.getByLabel("Rate per hour")).toHaveValue("60.00");
    const rateSlider = page.getByLabel("Hourly rate slider"); // no stops: min, max and step as given
    await expect(rateSlider).toHaveAttribute("min", "0");
    await expect(rateSlider).toHaveAttribute("max", "300");
    await expect(rateSlider).toHaveAttribute("step", "5");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("$60.00/h").first()).toBeVisible();
    await audit("my work");
    await shot("my-work-after");
  });

  await test.step("give the project a monthly budget: the bar shows on Clients and above the add form", async () => {
    if (!FEATURES.budgets) return; // hidden in this release (src/lib/features.ts)
    await gotoClient(page, "Acme Studio");
    await page.getByRole("button", { name: "Edit General" }).click();
    const amount = page.getByLabel("Budget amount");
    const slider = page.getByLabel("Budget slider");
    await amount.fill("100");
    // the arrows move one $100 (1 h) step, above $3,000 too; the box stays the way to type exact amounts
    await slider.focus();
    await slider.press("ArrowRight");
    await expect(amount).toHaveValue("200");
    await slider.press("ArrowLeft");
    await slider.press("ArrowLeft");
    await expect(amount).toHaveValue("");
    await amount.fill("1000");
    await slider.press("ArrowRight");
    await expect(amount).toHaveValue("1100");
    await slider.press("End");
    await expect(amount).toHaveValue("10000");
    await amount.fill("5000");
    await slider.press("ArrowRight");
    await expect(amount).toHaveValue("5100");
    await slider.press("ArrowRight");
    await expect(amount).toHaveValue("5200");
    await page.getByLabel("Budget unit").selectOption("hours");
    await amount.fill("10");
    await slider.press("ArrowRight");
    await expect(amount).toHaveValue("11");
    await amount.fill("100");
    await page.getByLabel("Budget unit").selectOption("dollars");
    await page.getByLabel("Budget period").selectOption("month");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    // 3 hours at $60/h = $180 so far: already past a $100 budget
    const over = "Budget: $180 of $100 this month · 180% · over budget";
    await expect(page.getByText(over)).toBeVisible();
    await shot("budget-on-clients");
    await audit("clients with a budget");

    await page.goto("/dashboard/month");
    await expect(page.getByText(over)).toBeVisible();
    await shot("budget-over");
    await audit("today, over budget");

    // a blank budget removes it again
    await gotoClient(page, "Acme Studio");
    await page.getByRole("button", { name: "Edit General" }).click();
    await page.getByLabel("Budget amount").fill("");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("$60.00/h").first()).toBeVisible();
    await expect(page.getByText(/Budget: /)).toBeHidden();
  });

  await test.step("confirm the email address (from the email the app sent)", async () => {
    await page.goto("/dashboard/account#account");
    await expect(page.getByRole("heading", { name: "Account", level: 1 })).toBeVisible();
    await audit("account");
    await shot("account");
    // Sign-up already sent one confirmation link; asking again replaces it, so wait for the NEW message only.
    await clearMail(user.email);
    await page.getByRole("button", { name: /send me a confirmation email/i }).click();
    const mail = await mailTo(user.email, /Confirm your email/);
    expect(mail.html).toContain("<!doctype html>"); // styled version
    expect(mail.text).toContain("Please confirm this email address"); // plain-text version
    const link = linkIn(mail.text, "/verify-email?token=");
    const confirmButton = page.getByRole("button", { name: "Confirm my email" });
    const confirmed = page.getByText("Thank you. Your email address is confirmed.");
    // Mail scanners open links: loading the page (a GET) must neither confirm the address nor use up the token.
    await page.goto(link);
    await expect(confirmButton).toBeVisible();
    await expect(confirmed).toHaveCount(0);
    await page.goto("/dashboard/account#account");
    await expect(page.getByText(/Not confirmed yet\./)).toBeVisible();

    await page.goto(link);
    await expect(confirmButton).toBeEnabled(); // enabled once hydrated, so the click runs the confirm, not a bare POST
    await confirmButton.click();
    await expect(confirmed).toBeVisible();
    await expect(
      page.getByText(
        "Thank you. Your email address is confirmed. To keep your account safe we signed it out everywhere, so please sign in again. If you did not create this account, reset your password now.",
        { exact: true },
      ),
    ).toBeVisible();
    // The first confirmation signs every device out, this one too: sign back in from the page's own link.
    const signIn = page.getByRole("link", { name: "Sign in", exact: true });
    await expect(signIn).toHaveAttribute("href", "/auth/v2/login");
    await signIn.click();
    await expect(page).toHaveURL(/\/auth\/v2\/login/);
    await page.getByLabel("Email", { exact: true }).fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(user.password);
    await page
      .getByRole("button", { name: /log in|sign in/i })
      .first()
      .click();
    await expect(page).toHaveURL(/dashboard/);
    await page.goto("/dashboard/account#account");
    // The account has loaded (not the skeleton) before its absent lines are counted, so a count of 0 means something.
    await expect(page.getByText("Email confirmed.", { exact: true })).toBeVisible();
    await expect(page.getByText(/Not confirmed yet\./)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /send me a confirmation email/i })).toHaveCount(0);

    await page.goto("/verify-email");
    await expect(page.getByText("This page needs the link from your email.")).toBeVisible();
    await expect(confirmButton).toHaveCount(0);
  });

  await test.step("each page's title is its menu entry's name, and its heading says what it shows", async () => {
    if (isPhone) return; // the phone menu is a drawer; the names are checked on desktop
    await page.goto("/dashboard/month");
    const pages: [menu: string, heading: RegExp, title: RegExp][] = [
      ["Invoices", /^Invoices$/, /^Invoices/],
      ["Clients", /^Clients$/, /^Clients/],
      ["Totals", /^Year summary/, /^Totals/],
      ["Time", /^Monthly calendar/, /^Time/],
      ["Account", /^Account$/, /^Account/],
    ];
    for (const [menu, heading, title] of pages) {
      if (menu === "Account") {
        // Account lives in the account menu at the top right (issue 217).
        await page.getByRole("button", { name: /^Account menu for/ }).click();
        await page.getByRole("menuitem", { name: "Account", exact: true }).click();
      } else {
        // Invoices, Clients, Totals and Time are tabs in the top strip.
        await page
          .getByRole("navigation", { name: "Main pages" })
          .getByRole("link", { name: menu, exact: true })
          .click();
      }
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
      await expect(page).toHaveTitle(title);
    }
  });
});
