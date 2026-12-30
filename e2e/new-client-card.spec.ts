import { clientRow, expect, gotoClient, signUpByApi, startDemo, startFreshAccount, test } from "./helpers";

/**
 * Clients: "New client" is a button in the page header that opens the form as a card at the top of the list; an empty page has
 * a card with a New client button instead. The numbers that used to sit in three tiles are one line under the title.
 */
test("with no clients the page has one New client button, and name boxes say what is left near their limit", async ({
  page,
  audit,
}) => {
  await signUpByApi(page);
  await page.goto("/dashboard/clients");
  const add = page.getByRole("button", { name: "New client" });
  const counts = page.getByText(/characters? left/);

  await test.step("the empty page has exactly one New client button", async () => {
    await expect(page.getByText("No clients yet")).toBeVisible();
    await expect(add).toHaveCount(1);
    await audit("Clients with no client");
  });

  await test.step("the button opens the form, and a long name counts down while typing", async () => {
    await add.click();
    const name = page.getByLabel("New client name");
    await expect(name).toBeFocused();
    await name.pressSequentially("a".repeat(75));
    await expect(page.getByText("5 characters left")).toBeVisible();
    await name.pressSequentially("a".repeat(6)); // 81 typed characters: the box keeps 80
    await expect(name).toHaveValue("a".repeat(80));
    await expect(page.getByText("0 characters left")).toBeVisible();
    await name.fill("Fernhill");
    await expect(counts).toHaveCount(0);
    await page.getByRole("button", { name: "Add client" }).click();
  });

  const profile = page.getByRole("region", { name: "Fernhill" });

  await test.step("Billing details says what the usual rate does, and counts the client's name", async () => {
    await profile.getByRole("tab", { name: "Billing" }).click();
    await expect(page.getByText(/The rate you bill is set on each project/)).toBeVisible();
    await page.getByLabel("Name in UseHourly").fill("a".repeat(75));
    await expect(page.getByText("5 characters left")).toBeVisible();
  });

  await test.step("Add a project counts the project's name", async () => {
    await profile.getByRole("tab", { name: /^Projects/ }).click();
    await page.getByRole("button", { name: "Add a project for Fernhill" }).first().click();
    await page.getByLabel("Project name").fill("a".repeat(75));
    await expect(page.getByText("5 characters left")).toBeVisible();
  });
});

test("a new client is added from the card in place, and the title line counts clients, projects and the month", async ({
  page,
}) => {
  await startFreshAccount(page, "Acme Studio");
  await page.goto("/dashboard/clients");
  await expect(page.getByRole("heading", { name: "Clients", level: 1 })).toBeVisible();

  await test.step("the way in is a New client button in the page header; no dashed card waits at the foot of the list", async () => {
    await expect(page.getByRole("button", { name: "New client" })).toHaveCount(1);
    const header = page.getByRole("heading", { name: "Clients", level: 1 }).locator("xpath=ancestor::header[1]");
    await expect(header.getByRole("button", { name: "New client" })).toHaveCount(1);
  });

  await test.step("the title line counts the clients and projects", async () => {
    await expect(page.getByText(/1 client · 1 project/).first()).toBeVisible();
  });

  await test.step("New client opens the form at the top of the list, and the new client appears", async () => {
    const plus = page.getByRole("button", { name: "New client" });
    await plus.click();
    await expect(plus).toHaveAttribute("aria-expanded", "true");
    const form = page.getByRole("region", { name: "New client" });
    await expect(form).toBeVisible();
    // The client's row in the list (the profile is its own screen on a phone, so it is not on the page yet).
    const first = clientRow(page, "Acme Studio");
    expect((await form.boundingBox())?.y ?? 0).toBeLessThan((await first.boundingBox())?.y ?? 0); // above the clients
    await page.getByLabel("New client name").fill("Fernhill");
    await page.getByRole("button", { name: "Add client" }).click();
    await expect(page.getByRole("region", { name: "Fernhill" })).toBeVisible();
    await expect(page.getByText(/2 clients · 1 project/).first()).toBeVisible();
    await expect(page.getByRole("region", { name: "New client" })).toHaveCount(0); // the form closed itself
  });

  await test.step("Cancel closes the form without adding anything", async () => {
    await page.getByRole("button", { name: "New client" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("region", { name: "New client" })).toHaveCount(0);
    await expect(page.getByText(/2 clients/).first()).toBeVisible();
  });
});

test("archived clients and projects open from a menu in the header, on a page of their own, and can be restored", async ({
  page,
}) => {
  await startDemo(page);
  await gotoClient(page, "Fable Labs"); // the demo client that owns Mobile app

  // nothing about the archive hangs at the foot of the page
  await expect(page.getByRole("button", { name: /Archived clients and projects/ })).toHaveCount(0);

  // archive a project from its edit form (immediate, with Undo), then find it on the archived page
  await page.getByRole("button", { name: "Edit Mobile app" }).click();
  await page.getByRole("button", { name: "Archive project" }).click();
  await expect(page.getByText(/Mobile app archived/)).toBeVisible();

  await page.getByRole("button", { name: "More actions for Clients" }).click();
  await page.getByRole("menuitem", { name: "Archived clients and projects" }).click();
  await expect(page).toHaveURL(/dashboard\/clients\/archived/);
  await expect(page.getByRole("heading", { name: "Archived", level: 1 })).toBeVisible();
  const row = page.locator("li", { hasText: "Mobile app ·" });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(page.getByText("Project restored.")).toBeVisible();
  await expect(page.getByText("Nothing archived.")).toBeVisible();

  await page.getByRole("link", { name: "Clients" }).first().click();
  await expect(page).toHaveURL(/dashboard\/clients$/);
  await gotoClient(page, "Fable Labs");
  await expect(page.getByText("Mobile app", { exact: true }).first()).toBeVisible(); // back where it was
});
