import { test, expect } from "@playwright/test";
import { loginTestAccount } from "./account-helpers";

test("admin creates, edits, resets and deletes users; normal accounts have no admin entry", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(60000);
  await page.goto("/");
  await loginTestAccount(page);
  await page.getByRole("button", { name: "Admin", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Users/ })).toBeVisible();
  await expect(
    page.getByLabel("Last seen reflects observed authenticated activity, not live presence."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Create user", exact: true }).click();
  await page.getByLabel("New username").fill("Panel_Driver");
  await page.getByRole("button", { name: "Auto Generate" }).click();
  const password = await page.getByLabel("Password", { exact: true }).inputValue();
  expect(password).toMatch(/^\d{6}$/);
  await page.getByRole("dialog").getByRole("button", { name: "Create user", exact: true }).click();
  const context = await browser.newContext({ baseURL });
  const driver = await context.newPage();
  const anotherBrowser = await browser.newContext({ baseURL });
  const other = await anotherBrowser.newPage();
  try {
    async function signIn(
      frontend: typeof driver,
      origin: string,
      username: string,
      secret: string,
    ) {
      await frontend.goto(origin);
      await frontend.getByRole("button", { name: "Sign in" }).click();
      await frontend.getByLabel("Username").fill(username);
      await frontend.getByLabel("Password", { exact: true }).fill(secret);
      await frontend.getByRole("button", { name: "Login", exact: true }).click();
    }
    const secondOrigin = process.env.DASHDEVIL_TEST_SECOND_ORIGIN || "/";
    await signIn(driver, "/", "Panel_Driver", password);
    await signIn(other, secondOrigin, "Panel_Driver", password);
    await expect(other.getByRole("button", { name: "Account menu" })).toBeVisible();
    await expect(driver.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
    await expect(driver.getByRole("button", { name: "Admin", exact: true })).toHaveCount(0);
    const row = page.getByRole("row").filter({ hasText: "Panel_Driver" });
    await row.getByRole("button", { name: /^Edit / }).click();
    await page.getByLabel("Username", { exact: true }).fill("bad name");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("Username must contain");
    await page.getByLabel("Username", { exact: true }).fill("Panel_Renamed");
    await page.getByLabel("Avatar", { exact: true }).setInputFiles({
      name: "avatar.webp",
      mimeType: "image/webp",
      buffer: Buffer.from(
        "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAUAmJaACdLoB+AADsAD+8ut//NgVzXPv9//S4P0uD9Lg/9KQAAA=",
        "base64",
      ),
    });
    let release!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/api/account/admin/users/*/profile", async (route) => {
      await pendingSave;
      await route.continue();
    });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("button").filter({ hasText: /^Copy password$/ })).toBeEnabled();
    release();
    await expect(page.getByRole("status")).toContainText("Profile saved");
    await page.unroute("**/api/account/admin/users/*/profile");
    await page.getByRole("button", { name: "Dismiss password" }).click();
    await expect(page.getByLabel("Temporary password", { exact: true })).toHaveCount(0);
    await driver.reload();
    await expect(driver.getByText("Panel_Renamed", { exact: true })).toBeVisible();
    await page
      .getByRole("row")
      .filter({ hasText: "Panel_Renamed" })
      .getByRole("button", { name: /^Edit / })
      .click();
    await page.getByRole("button", { name: "Remove avatar" }).click();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("status")).toContainText("Profile saved");
    await info.attach("admin-users", { body: await page.screenshot(), contentType: "image/png" });
    const renamed = page.getByRole("row").filter({ hasText: "Panel_Renamed" });
    await renamed.getByRole("button", { name: /More actions/ }).click();
    await page.getByRole("menuitem", { name: "Reset password" }).click();
    await page.getByRole("button", { name: "Confirm reset", exact: true }).click();
    const temporary = page.getByLabel("Temporary password", { exact: true });
    await expect(temporary).toBeVisible();
    const newPassword = await temporary.inputValue();
    for (const session of [driver, other]) {
      await session.reload();
      await expect(session.getByRole("button", { name: "Sign in" })).toBeVisible();
    }
    await signIn(other, secondOrigin, "Panel_Renamed", newPassword);
    await expect(other.getByRole("heading", { name: "Change temporary password" })).toBeVisible();
    await page.getByRole("button", { name: "Dismiss password" }).click();
    await renamed.getByRole("button", { name: /More actions/ }).click();
    await page.getByRole("menuitem", { name: "Delete user" }).click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(renamed).toBeVisible();
    await renamed.getByRole("button", { name: /More actions/ }).click();
    await page.getByRole("menuitem", { name: "Delete user" }).click();
    await page.getByRole("button", { name: "Permanently delete", exact: true }).click();
    await expect(page.getByText("Panel_Renamed", { exact: true })).toHaveCount(0);
    await page
      .getByRole("row")
      .filter({ hasText: "Test_Driver" })
      .getByRole("button", { name: /More actions/ })
      .click();
    await expect(page.getByRole("menuitem", { name: "Delete user" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.getByRole("heading", { name: /Users/ })).toBeVisible();
    await expect(page.getByLabel("Temporary password", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Back to game", exact: true }).click();
    await expect(page.getByRole("button", { name: /Long Drive/ })).toBeVisible();
  } finally {
    await Promise.all([context.close(), anotherBrowser.close()]);
  }
});
