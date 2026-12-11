import { chromium, test, expect, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loginTestAccount } from "./account-helpers";

test.describe.configure({ mode: "serial" });

const secondOrigin = process.env.DASHDEVIL_TEST_SECOND_ORIGIN;
async function waitForRenewal(page: Page) {
  await page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/auth/refresh" && response.ok(),
    { timeout: 20_000 },
  );
}

test("temporary admin changes password, plays with an independent session, then logout forfeits every tab of only that session", async ({
  browser,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  const contexts = await Promise.all([
    browser.newContext({ baseURL }),
    browser.newContext({ baseURL }),
  ]);
  const [host, guest] = await Promise.all(contexts.map((context) => context.newPage()));
  try {
    if (secondOrigin) {
      await host.addInitScript(() => {
        const now = Date.now.bind(Date);
        Date.now = () => now() - 30 * 60_000;
      });
    }
    await host.goto("/");
    await expect(host.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
    await host.getByRole("button", { name: "Sign in" }).click();
    const backendOrigin = new URL(process.env.DASHDEVIL_TEST_BACKEND!).origin;
    await expect
      .poll(() => {
        const url = new URL(host.url());
        return url.origin + url.pathname;
      })
      .toBe(`${backendOrigin}/api/auth/authorize`);
    await host.getByLabel("Username").fill("test_driver");
    const temporary = process.env.DASHDEVIL_TEST_ACCOUNT_PASSWORD!;
    await host.getByLabel("Password", { exact: true }).fill(temporary);
    await host.getByRole("button", { name: "Login", exact: true }).click();
    await expect(host.getByRole("heading", { name: "Change temporary password" })).toBeVisible();
    await host.reload();
    await expect(host.getByRole("heading", { name: "Change temporary password" })).toBeVisible();
    const password = `${temporary} changed with spaces`;
    await host.getByLabel("New password", { exact: true }).fill(password);
    await host.getByLabel("Confirm new password").fill("different password");
    await host.getByRole("button", { name: "Save password" }).click();
    await expect(host.getByRole("alert")).toHaveText("Passwords do not match");
    await host.getByLabel("Confirm new password").fill(password);
    await host.getByRole("button", { name: "Save password" }).click();
    await expect(host.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
    process.env.DASHDEVIL_TEST_ACCOUNT_PASSWORD = password;
    await host.reload();
    await expect(host.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
    await expect(host.getByText("Test_Driver", { exact: true })).toBeVisible();
    await expect(host.getByRole("button", { name: "Open chat" })).toBeEnabled();
    await info.attach("authenticated-menu", {
      body: await host.screenshot(),
      contentType: "image/png",
    });
    await guest.goto("/");
    await loginTestAccount(guest);
    await host.getByRole("button", { name: /Drag Race/ }).click();
    await host.getByRole("button", { name: "Create Room", exact: true }).click();
    await expect(host.getByTestId("room-code")).toHaveText(/^\d{4}$/);
    const code = await host.getByTestId("room-code").innerText();
    await host.reload();
    await expect(host).toHaveURL(/\/multiplayer\/drag-race$/);
    await expect(host.getByTestId("room-code")).toHaveText(code);
    const logout = await contexts[0].newPage();
    await logout.goto(secondOrigin || "/");
    await expect(logout.getByRole("button", { name: "Account menu" })).toBeVisible();
    await guest.getByRole("button", { name: /Drag Race/ }).click();
    await guest.getByRole("button", { name: "Join Room", exact: true }).click();
    await guest.getByLabel("Room code").fill(code);
    await guest.getByLabel("Room code").press("Enter");
    for (const page of [host, guest]) {
      await expect(page.getByTestId("room-code")).toHaveText(/^\d{4}$/);
      await expect(
        page
          .getByRole("listitem")
          .filter({ hasText: "(You)" })
          .getByTitle("Test_Driver", { exact: true }),
      ).toBeVisible();
    }
    await host.getByRole("button", { name: "Ready", exact: true }).click();
    await expect(
      guest
        .getByRole("listitem")
        .filter({ hasNotText: "(You)" })
        .getByText("Ready", { exact: true }),
    ).toBeVisible();
    await guest.getByRole("button", { name: "Ready", exact: true }).click();
    await host.getByRole("button", { name: "Start round" }).click();
    for (const page of [host, guest]) {
      await expect(page.getByRole("img", { name: "Multiplayer race" })).toBeVisible();
      await expect
        .poll(async () => Number(await page.getByTestId("round-time").textContent()))
        .toBeGreaterThan(0);
    }
    if (secondOrigin) {
      await Promise.all([waitForRenewal(host), waitForRenewal(logout)]);
      await expect(host.getByRole("img", { name: "Multiplayer race" })).toBeVisible();
      await expect(guest.getByRole("img", { name: "Multiplayer race" })).toBeVisible();
    }
    await logout.getByRole("button", { name: "Account menu" }).click();
    await logout.getByRole("menuitem", { name: "Profile", exact: true }).click();
    await expect(
      logout.getByRole("dialog").getByText("Test_Driver", { exact: true }),
    ).toBeVisible();
    await logout.getByRole("button", { name: "Close", exact: true }).click();
    await expect(logout.getByRole("dialog")).toHaveCount(0);
    await logout.getByRole("button", { name: "Account menu" }).click();
    await logout.getByRole("menuitem", { name: "Logout", exact: true }).click();
    for (const page of [host, logout]) {
      await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
      expect(
        await page.evaluate(() =>
          Object.keys(sessionStorage).filter((key) => key.startsWith("dashdevil-seat:")),
        ),
      ).toEqual([]);
    }
    await expect(guest.getByRole("dialog")).toContainText("Round Over", { timeout: 10000 });
    await expect(guest.getByRole("dialog")).toContainText(/won|win|victory/i);
    await guest.getByRole("button", { name: "Return to Lobby", exact: true }).click();
    await guest.getByRole("button", { name: "Leave", exact: true }).click();
    const confirm = guest.getByRole("button", { name: "Confirm leave", exact: true });
    if (await confirm.isVisible()) await confirm.click();
    await guest.getByRole("button", { name: "Back", exact: true }).click();
    await expect(guest.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
    await info.attach("guest-after-logout", {
      body: await guest.screenshot(),
      contentType: "image/png",
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("concurrent first sign-ins share browser logout across both frontends", async ({ page }) => {
  test.skip(!secondOrigin, "Requires two frontend origins");
  const second = await page.context().newPage();
  try {
    await Promise.all([page.goto("/"), second.goto(secondOrigin!)]);
    const password = process.env.DASHDEVIL_TEST_ACCOUNT_PASSWORD!;
    await Promise.all(
      [page, second].map(async (tab) => {
        await tab.getByRole("button", { name: "Sign in" }).click();
        await tab.getByLabel("Username").fill("Test_Driver");
        await tab.getByLabel("Password", { exact: true }).fill(password);
      }),
    );
    await Promise.all(
      [page, second].map((tab) => tab.getByRole("button", { name: "Login", exact: true }).click()),
    );
    for (const tab of [page, second])
      await expect(tab.getByRole("button", { name: "Account menu" })).toBeVisible();
    await second.getByRole("button", { name: "Account menu" }).click();
    await second.getByRole("menuitem", { name: "Logout", exact: true }).click();
    for (const tab of [page, second])
      await expect(tab.getByRole("button", { name: "Sign in" })).toBeVisible();
  } finally {
    await second.close();
  }
});

test("a restarted browser recovers its restored room tab and opens another frontend", async ({
  baseURL,
}, info) => {
  test.skip(!secondOrigin, "Requires unrelated frontend sites and third-party cookie blocking");
  const profile = await mkdtemp(join(tmpdir(), "dashdevil-browser-"));
  const launch = () =>
    chromium.launchPersistentContext(profile, {
      channel: "chrome",
      ...info.project.use.launchOptions,
      args: [...(info.project.use.launchOptions?.args ?? []), "--restore-last-session"],
    });
  try {
    const first = await launch();
    let code: string;
    try {
      const page = first.pages()[0] ?? (await first.newPage());
      await page.goto(baseURL!);
      await loginTestAccount(page);
      await page.getByRole("button", { name: /Road Rage/ }).click();
      await page.getByRole("button", { name: "Create Room", exact: true }).click();
      await expect(page.getByTestId("connection-state")).toHaveText("Connected");
      code = await page.getByTestId("room-code").innerText();
    } finally {
      await first.close();
    }
    const restarted = await launch();
    try {
      await expect
        .poll(() => restarted.pages().some((page) => page.url() !== "about:blank"))
        .toBe(true);
      const restored = restarted.pages().find((page) => page.url() !== "about:blank")!;
      await expect(restored).toHaveURL(/\/multiplayer\/road-rage$/);
      await expect(restored.getByTestId("room-code")).toHaveText(code);
      await expect(restored.getByTestId("connection-state")).toHaveText("Connected");
      const page = await restarted.newPage();
      await page.goto(`${secondOrigin}/admin`);
      await expect(page).toHaveURL(`${secondOrigin}/admin`);
      await expect(page.getByRole("heading", { name: /^Users/ })).toBeVisible();
    } finally {
      await restarted.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});

test("avatar edits compress oversized sources, save explicitly, discard on Escape and retain errors", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/");
  await loginTestAccount(page);
  const otherContext = await browser.newContext({ baseURL });
  const other = await otherContext.newPage();
  const sameBrowser = await page.context().newPage();
  await sameBrowser.goto(secondOrigin || "/");
  await expect(sameBrowser.getByRole("button", { name: "Account menu" })).toBeVisible();
  await other.goto("/");
  await loginTestAccount(other);
  const trigger = page.getByRole("button", { name: "Account menu" });
  async function openProfile() {
    await trigger.click();
    await page.getByRole("menuitem", { name: "Profile", exact: true }).click();
  }
  await openProfile();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Test_Driver", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Logout", exact: true })).toHaveCount(0);
  // A real decoded image over 2 MB verifies browser compression before the API.
  const sharp = (await import("sharp")).default;
  const source = await sharp({
    create: { width: 1200, height: 1200, channels: 4, background: "red" },
  })
    .png()
    .toBuffer();
  const oversized = Buffer.concat([source, Buffer.alloc(2 * 1024 * 1024)]);
  const upload = async () => {
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Change avatar" }).focus();
    await page.keyboard.press("Enter");
    await (await chooser).setFiles({ name: "large.png", mimeType: "image/png", buffer: oversized });
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  };
  await upload();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await openProfile();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(dialog.locator("img")).toHaveCount(0);
  await upload();
  await page.route("**/api/account/profile", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ error: "Unable to save. Try again" }),
    }),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Unable to save. Try again");
  await page.unroute("**/api/account/profile");
  const savedRequest = page.waitForRequest("**/api/account/profile");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const payload = (await savedRequest).postDataJSON();
  expect(payload.username).toBeUndefined();
  const output = Buffer.from(payload.avatar, "base64");
  expect(output.length).toBeLessThanOrEqual(512 * 1024);
  const metadata = await sharp(output).metadata();
  expect(metadata.width).toBeLessThanOrEqual(512);
  expect(metadata.height).toBeLessThanOrEqual(512);
  await expect(page.getByRole("button", { name: "Change password", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Logout", exact: true })).toHaveCount(0);
  await expect(page.getByRole("dialog").locator("img")).toBeVisible();
  await test
    .info()
    .attach("saved-profile", { body: await page.screenshot(), contentType: "image/png" });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await expect(page.getByText("Test_Driver", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Test_Driver avatar").locator("img")).toBeVisible();
  await openProfile();
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  const previousPassword = process.env.DASHDEVIL_TEST_ACCOUNT_PASSWORD!;
  const newPassword = `${previousPassword} profile`;
  await page.getByLabel("Current password", { exact: true }).fill("wrong password");
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Save password", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Current password is incorrect");
  await expect(page.getByLabel("New password", { exact: true })).toHaveValue(newPassword);
  await page.getByLabel("Current password", { exact: true }).fill(previousPassword);
  await page.getByRole("button", { name: "Save password", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Password changed");
  process.env.DASHDEVIL_TEST_ACCOUNT_PASSWORD = newPassword;
  await sameBrowser.reload();
  await expect(sameBrowser.getByRole("button", { name: "Account menu" })).toBeVisible();
  await sameBrowser.close();
  await other.reload();
  await expect(other.getByRole("button", { name: "Sign in" })).toBeVisible();
  await otherContext.close();
  await page.getByRole("button", { name: "Remove avatar", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("dialog").locator("img")).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await trigger.click();
  await page.getByRole("menuitem", { name: "Logout", exact: true }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Username", { exact: true }).fill("Test_Driver");
  await page
    .getByLabel("Password", { exact: true })
    .fill(process.env.DASHDEVIL_TEST_ACCOUNT_PASSWORD!);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
});
