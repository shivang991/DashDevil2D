import { expect, test, type Page } from "@playwright/test";

const origin = "http://127.0.0.1:4173";

async function mockBrowserSignIn(page: Page, signedIn: boolean) {
  await page.route("**/__transport-config", (route) => route.fulfill({ json: { server: origin } }));
  await page.route("**/api/ping", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/auth/authorize?**", (route) => {
    const authorization = new URL(route.request().url());
    const callback = new URL(authorization.searchParams.get("callback")!);
    callback.searchParams.set("state", authorization.searchParams.get("state")!);
    if (signedIn) callback.searchParams.set("code", "navigation-test-code");
    else callback.searchParams.set("error", "login_required");
    return route.fulfill({ status: 303, headers: { location: callback.href } });
  });
  const account = {
    id: 1,
    username: "Driver",
    admin: false,
    mustChangePassword: false,
    expires: "2099-01-01",
  };
  await page.route("**/api/auth/exchange", (route) =>
    route.fulfill({
      json: {
        session: account,
        accessToken: "navigation-test-access",
        refreshToken: "navigation-test-refresh",
        accessExpiresAt: "2099-01-01",
      },
    }),
  );
  await page.route("**/api/account", (route) => route.fulfill({ json: account }));
}

test("multiplayer deep links, mode history, refresh and unknown URLs", async ({ page }) => {
  await mockBrowserSignIn(page, true);
  await page.goto(`${origin}/multiplayer/road-rage`);
  await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
  await page.getByRole("button", { name: "Drag Race", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/multiplayer/drag-race`);
  await page.goBack();
  await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
  await page.goForward();
  await expect(page.getByTestId("selected-mode")).toHaveText("Drag Race");
  await page.reload();
  await expect(page.getByTestId("selected-mode")).toHaveText("Drag Race");
  await page.goto(`${origin}/unknown`);
  await expect(page).toHaveURL(`${origin}/`);
  await expect(page.getByRole("button", { name: /Long Drive/ })).toBeVisible();
});

test("solo Back cancellation preserves run; confirmation ends it; reload starts fresh", async ({
  page,
}) => {
  await page.goto(origin);
  await page.getByRole("button", { name: /Long Drive/ }).click();
  await expect(page).toHaveURL(`${origin}/long-drive`);
  await expect(page.locator("canvas")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "End run?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/long-drive`);
  await expect(page.locator("canvas")).toBeVisible();
  await page.goBack();
  await page.getByRole("button", { name: "End run", exact: true }).click();
  await expect(page).toHaveURL(`${origin}/`);
  await page.goForward();
  await expect(page.locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(`${origin}/long-drive`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("canvas")).toBeVisible();
});

test.describe("mobile navigation", () => {
  test.use({ hasTouch: true, viewport: { width: 360, height: 640 } });
  test("Long Drive back button works without opening settings", async ({ page }) => {
    await page.goto(`${origin}/long-drive`);
    const back = page.getByRole("button", { name: "Back", exact: true });
    await expect(back).toBeVisible();
    const bounds = await back.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await back.tap();
    await expect(page.getByRole("dialog", { name: "End run?" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/long-drive`);
    await back.click();
    await page.getByRole("button", { name: "End run", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/`);
  });
});

test("browser Back restores the saved sound setting on menu", async ({ page }) => {
  await page.clock.install();
  await page.goto(origin);
  await page.getByRole("button", { name: "Mute sound", exact: true }).click();
  await page.getByRole("button", { name: /Long Drive/ }).click();
  await page.clock.runFor(5100);
  await page.goBack();
  await page.getByRole("button", { name: "End run", exact: true }).click();
  await expect(page.getByRole("button", { name: "Enable sound", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Enable sound", exact: true }).click();
  await expect(page.getByRole("button", { name: "Mute sound", exact: true })).toBeVisible();
});

test("an unauthenticated multiplayer deep link retains the requested guest mode", async ({
  page,
}) => {
  await mockBrowserSignIn(page, false);
  await page.goto(`${origin}/multiplayer/road-rage`);
  await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
  await expect(page).toHaveURL(`${origin}/multiplayer/road-rage`);
  await expect(page.getByRole("button", { name: "Login to join devils" })).toBeDisabled();
});
