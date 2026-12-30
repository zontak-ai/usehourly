import type { Locator } from "@playwright/test";

import { boxOf, expect, newUser, PHONE_SIZES, setTheme, sql, startFreshAccount, test } from "./helpers";

/** The Agents page (issue 880): from the homepage to it, the connect steps, a token made by hand, and Turn off. */
test("from the homepage, a new user signs up and lands on Agents, ready to connect one", async ({ page, shot }) => {
  const user = newUser();
  await page.goto("/");
  await page.getByRole("link", { name: "Connect your agent" }).click();
  await expect(page).toHaveURL(/\/auth\/v2\/register\?next=/);
  await expect(page.getByRole("button", { name: /continue with google/i })).toBeVisible(); // the social buttons need the page's script
  await page.getByLabel("Name", { exact: true }).fill(user.name);
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await page.getByLabel("Password", { exact: true }).fill(user.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/dashboard\/agents$/);
  await expect(page.getByRole("heading", { name: "Agents", level: 1 })).toBeVisible();
  await expect(page.getByText("No agents connected yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible();
  await expect(page.getByText(/\/api\/mcp$/).first()).toBeVisible();
  await shot("agents-after-sign-up");
});

test("the account menu leads to Agents, also on a phone", async ({ page }) => {
  await startFreshAccount(page, "Acme");
  await page.getByRole("button", { name: /^Account menu for/ }).click();
  await page.getByRole("menuitem", { name: "Agents", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard\/agents$/);
});

test("an agent is connected in words, and a token is made, shown once, listed and turned off", async ({
  page,
  shot,
}) => {
  await startFreshAccount(page, "Acme");
  await page.goto("/dashboard/agents");

  // Short steps for the chosen assistant, each with its link or the text to copy right there.
  await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Claude connectors" })).toHaveAttribute(
    "href",
    "https://claude.ai/customize/connectors",
  );
  await expect(page.getByText(/\/api\/mcp$/).first()).toBeVisible(); // the address to paste
  await page.getByRole("heading", { name: "Connect an agent" }).scrollIntoViewIfNeeded();
  await shot("connect-steps");
  // From the Claude steps, one press leads to the two commands for Claude Code.
  await page.getByRole("button", { name: "Connect with two commands" }).click();
  await expect(page.getByRole("button", { name: "Claude Code" }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/^claude mcp add --transport http usehourly http.*\/api\/mcp$/)).toBeVisible();
  await expect(page.getByText("claude mcp login usehourly", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cursor" }).first().click();
  const cursor = await page.getByRole("link", { name: "Add to Cursor" }).getAttribute("href");
  expect(cursor).toMatch(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=usehourly&config=/);
  const config = JSON.parse(Buffer.from(decodeURIComponent(cursor?.split("config=")[1] ?? ""), "base64").toString());
  expect(config.url).toMatch(/\/api\/mcp$/);
  await page.getByRole("button", { name: "Claude Code" }).first().click();
  await expect(page.getByText("claude mcp add --transport http usehourly").first()).toBeVisible();
  // VS Code: a one-click install link carrying the server's settings, and the Command Palette way as a fallback.
  await page.getByRole("button", { name: "VS Code" }).click();
  const vscode = (await page.getByRole("link", { name: "Add to VS Code" }).getAttribute("href")) ?? "";
  expect(vscode).toMatch(/^vscode:mcp\/install\?/);
  const server = JSON.parse(decodeURIComponent(vscode.split("?")[1]));
  expect(server).toMatchObject({ name: "usehourly", type: "http" });
  expect(server.url).toMatch(/^http.*\/api\/mcp$/);
  await expect(page.getByText(/MCP: Add Server/)).toBeVisible();
  // Devin Desktop (formerly Windsurf): the entry to paste into its MCP config file.
  await page.getByRole("button", { name: "Devin Desktop (Windsurf)" }).click();
  await expect(page.getByText(/"usehourly": \{ "url": "http.*\/api\/mcp" \}/)).toBeVisible();
  // Any other MCP app: the address and the sign-in.
  await page.getByRole("button", { name: "Another app" }).first().click();
  await expect(page.getByText(/Any app that supports MCP works/)).toBeVisible();
  await expect(page.getByText(/\/api\/mcp$/).first()).toBeVisible();

  // The token form opens on a press: one-tap name, a clear choice of what it may do, how long it lives.
  await expect(page.getByText("No agents connected yet.")).toBeVisible();
  await page.getByRole("button", { name: "Make a token" }).click();
  await expect(page.getByLabel("What is it for?")).toBeFocused();
  await page.getByRole("button", { name: "Cursor", exact: true }).last().click();
  await expect(page.getByLabel("What is it for?")).toHaveValue("Cursor");
  await page.getByText("Read and change", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /^Read and change/ })).toBeChecked();
  await page.getByRole("button", { name: "1 year" }).click();
  await page.getByRole("button", { name: "Make token" }).click();

  await expect(page.getByText("Copy your new token now.")).toBeVisible();
  await expect(page.getByText(/uh_[A-Za-z0-9_-]{20,}/).first()).toBeVisible();
  await shot("token-made");
  await page.getByRole("button", { name: "I've saved it" }).click();
  await expect(page.getByText("Copy your new token now.")).toHaveCount(0);

  // The row stays, without the secret. A new agent only drafts; unticking the box lets its time count at once.
  const row = page.getByRole("listitem").filter({ hasText: "Last activity" });
  await expect(row).toContainText("Read and draft");
  const draftsOnly = page.getByRole("checkbox", { name: "Drafts only for Cursor" });
  await expect(draftsOnly).toBeChecked();
  await draftsOnly.click();
  await expect(row).toContainText("Read and write");
  await expect(draftsOnly).not.toBeChecked();

  // Turn off asks once, then the agent moves to the folded list, where it can be deleted.
  const turnOff = page.getByRole("button", { name: "Turn off Cursor" });
  await turnOff.click();
  await expect(page.getByText("It stops working right away. Time it logged stays.")).toBeVisible();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(turnOff).toBeVisible(); // kept
  await turnOff.click();
  await page.getByRole("button", { name: "Yes, turn off" }).click();
  await expect(page.getByText("No agents connected yet.")).toBeVisible();
  await page.getByText("Not connected (1)").click();
  await expect(row).toContainText("Turned off");
  await page.getByRole("button", { name: "Delete Cursor" }).click();
  await expect(page.getByText(/Not connected/)).toHaveCount(0);
});

/** Puts `count` agents straight into the database: making them through the form is slow and tests nothing more. */
function addAgents(email: string, count: number, access: "read" | "write") {
  const expires = Math.floor(Date.now() / 1000) + 86400 * 30;
  for (let i = 1; i <= count; i++) {
    sql(
      `INSERT INTO api_tokens (id, user_id, name, token_hash, prefix, access, token_version, expires_at)
       SELECT 'e2e-tok-${i}-' || id, id, 'Helper ${i}', 'e2e-hash-${i}-' || id, 'uh_e2e${i}', '${access}', token_version, ${expires}
       FROM auth_users WHERE email='${email}'`,
    );
  }
}

test("a long list of agents is paged, three to a page on a phone", async ({ page }) => {
  const user = await startFreshAccount(page, "Acme");
  addAgents(user.email, 4, "read");
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/dashboard/agents");
  const rows = page.getByRole("list").filter({ hasText: "Helper" }).getByRole("listitem");
  await expect(rows).toHaveCount(3); // page 1 of 2
  const pager = page.getByRole("navigation", { name: "agents pages" });
  await expect(pager).toContainText("1–3 of 4");
  await pager.getByRole("button", { name: /Next/ }).click();
  await expect(rows).toHaveCount(1); // the fourth agent is on page 2
  await expect(pager).toContainText("4–4 of 4");
});

test("on a phone, Turn off and Delete stand under an agent's text", async ({ page }) => {
  const user = await startFreshAccount(page, "Acme");
  addAgents(user.email, 1, "write");
  const usedAt = Math.floor(Date.now() / 1000); // so the row shows two dates
  sql(
    `UPDATE api_tokens SET last_used_at = ${usedAt}
     WHERE user_id IN (SELECT id FROM auth_users WHERE email='${user.email}')`,
  );
  await page.goto("/dashboard/agents");
  const row = page.getByRole("listitem").filter({ hasText: "Last activity" });
  const activity = row.getByText(/^Last activity/);

  /** `button` is below `above`, starts where the text starts, and the text reaches the row's right padding. */
  const expectUnderText = async (button: Locator, above: Locator) => {
    for (const size of PHONE_SIZES) {
      await page.setViewportSize(size);
      await expect(button).toBeVisible();
      const [rowBox, textBox, aboveBox, buttonBox] = await Promise.all([
        boxOf(row),
        boxOf(activity),
        boxOf(above),
        boxOf(button),
      ]);
      expect(buttonBox.y).toBeGreaterThanOrEqual(aboveBox.y + aboveBox.height);
      expect(Math.abs(buttonBox.x - textBox.x)).toBeLessThanOrEqual(2);
      expect(rowBox.x + rowBox.width - (textBox.x + textBox.width)).toBeLessThanOrEqual(24);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    }
  };

  const turnOff = page.getByRole("button", { name: "Turn off Helper 1" });
  await expectUnderText(turnOff, row.getByText("Time from this agent waits for your OK"));
  await turnOff.click();
  await page.getByRole("button", { name: "Yes, turn off" }).click();
  await page.getByText("Not connected (1)").click();
  await expectUnderText(page.getByRole("button", { name: "Delete Helper 1" }), activity);
});

test("the page fits at 1440 and 390, light and dark", async ({ page, isPhone, audit, a11y, shot }) => {
  const user = await startFreshAccount(page, "Acme");
  addAgents(user.email, 2, "write");
  await page.setViewportSize(isPhone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto("/dashboard/agents");
  await expect(page.getByRole("button", { name: "Turn off Helper 1" })).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    await audit(`Agents, ${theme}`);
    await a11y(`agents-${theme}`);
    await shot(`agents-${theme}`);
  }
  await page.getByRole("button", { name: "Turn off Helper 1" }).click();
  await page.getByRole("button", { name: "Make a token" }).click();
  await expect(page.getByRole("button", { name: "Make token" })).toBeVisible();
  for (const theme of ["dark", "light"] as const) {
    await setTheme(page, theme);
    await audit(`Agents with the question and the form open, ${theme}`);
    await shot(`agents-open-${theme}`);
  }
});
