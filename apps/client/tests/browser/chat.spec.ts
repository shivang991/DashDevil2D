import { test, expect, type Page } from "@playwright/test";
import { loginTestAccount } from "./account-helpers";

const backend = process.env.DASHDEVIL_TEST_BACKEND!;
const accessTokens = new WeakMap<Page, Promise<string>>();

function observeBrowserGrant(page: Page) {
  page.on("response", (response) => {
    if (
      response.ok() &&
      [`${backend}/api/auth/exchange`, `${backend}/api/auth/refresh`].includes(response.url())
    )
      accessTokens.set(
        page,
        response.json().then(({ accessToken }) => accessToken),
      );
  });
}

async function authenticatedFixture(page: Page) {
  await expect.poll(() => accessTokens.has(page)).toBe(true);
  return { server: backend, authorization: `Bearer ${await accessTokens.get(page)}` };
}

test.beforeEach(({ page }) => observeBrowserGrant(page));

const createAccount = async (page: Page, username: string) =>
  page.evaluate(
    async ({ username, server, authorization }) => {
      const response = await fetch(`${server}/api/account/admin/users`, {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json", Authorization: authorization },
        body: JSON.stringify({ username, password: "123456" }),
      });
      return response.json();
    },
    { username, ...(await authenticatedFixture(page)) },
  );

async function loginDriver(page: Page, username: string) {
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Username", { exact: true }).fill(username);
  await page.getByLabel("Password", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Login", exact: true }).click();
}

test("open chat keeps its size from the menu through the multiplayer lobby", async ({ page }) => {
  const panel = page.getByRole("complementary", { name: "Chat" });
  await page.goto("/");
  await loginTestAccount(page);
  await page.getByRole("button", { name: "Open chat" }).click();
  await expect(panel).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  const desktop = await panel.boundingBox();
  await page.setViewportSize({ width: 390, height: 844 });
  const mobile = await panel.boundingBox();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: /^Drag Race/ }).click();
  await expect(page.getByRole("button", { name: "Create Room" })).toBeVisible();
  expect(await panel.boundingBox()).toEqual(desktop);
  const multiplayer = (await page.getByRole("main").boundingBox())!;
  expect(multiplayer.x + multiplayer.width).toBeLessThanOrEqual(desktop!.x);

  await page.getByRole("button", { name: "Create Room" }).click();
  await expect(page.getByTestId("room-code")).toBeVisible();
  expect(await panel.boundingBox()).toEqual(desktop);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.boundingBox()).toEqual(mobile);
});

test("persistent DMs, unread, responsive panel and Long Drive visibility", async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(90000);
  await page.goto("/");
  await loginTestAccount(page);
  const created = await createAccount(page, "Chat_Opponent");
  await createAccount(page, "Chat_Reserve");
  const context = await browser.newContext({ baseURL });
  const peer = await context.newPage();
  observeBrowserGrant(peer);
  try {
    await peer.goto("/");
    await loginDriver(peer, "Chat_Opponent");
    await expect(page.getByRole("complementary", { name: "Chat" })).toHaveCount(0);
    await page.getByRole("button", { name: /Open chat/ }).click();
    await page.getByLabel("Search accounts").fill("chat_oppo");
    await page.getByRole("button", { name: /Open conversation with Chat_Opponent/ }).click();
    await expect(page.getByText("No messages yet.")).toBeVisible();
    // Empty conversations still refresh identity; no exchanged message is required.
    for (const username of ["Chat_Renamed", "Chat_Opponent"]) {
      await page.evaluate(
        async ({ id, username, server, authorization }) => {
          await fetch(`${server}/api/account/admin/users/${id}/profile`, {
            method: "POST",
            credentials: "omit",
            headers: { "Content-Type": "application/json", Authorization: authorization },
            body: JSON.stringify({ username }),
          });
        },
        { id: created.user.id, username, ...(await authenticatedFixture(page)) },
      );
      await expect(
        page.getByRole("complementary", { name: "Chat" }).getByText(username, { exact: true }),
      ).toBeVisible();
    }

    await expect(peer.getByRole("button", { name: /Open chat/ })).not.toContainText("1");
    await page.getByLabel("Message", { exact: true }).fill("Hello from the menu");
    await page.getByLabel("Message", { exact: true }).press("Enter");
    await expect(page.getByText("Hello from the menu", { exact: true })).toBeVisible();
    await expect(peer.getByRole("button", { name: /Open chat/ })).toContainText("1");
    await peer.bringToFront();
    await peer.getByRole("button", { name: /Open chat/ }).click();
    await peer.getByRole("button", { name: /Open conversation with Test_Driver/ }).click();
    await expect(peer.getByText("Hello from the menu", { exact: true })).toBeVisible();
    await page.bringToFront();
    await page.getByRole("button", { name: "Close chat" }).click();
    await page.reload();
    await expect(page.getByRole("complementary", { name: "Chat" })).toHaveCount(0);
    await page.getByRole("button", { name: /Open chat/ }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = page.getByRole("complementary", { name: "Chat" });
    await expect(panel).toBeVisible();
    expect((await panel.boundingBox())!.width).toBe(390);
    await page.screenshot({ path: info.outputPath("issue67-chat-mobile.png") });
    await info.attach("chat-mobile", { body: await page.screenshot(), contentType: "image/png" });
    await page.getByRole("button", { name: "Close chat" }).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await peer.getByRole("button", { name: "Close chat" }).click();
    await page.getByRole("button", { name: /Open chat/ }).click();
    await page.getByRole("button", { name: /Open conversation with Chat_Opponent/ }).click();
    const challenge = page.getByRole("button", { name: "Challenge", exact: true });
    const dialog = page.getByRole("dialog", { name: "Open challenge?" });
    let roomsCreated = 0;
    let invitations = 0;
    page.on("request", (request) => {
      if (request.method() !== "POST") return;
      if (request.url().includes("/admission?mode=")) roomsCreated++;
      if (request.url().endsWith("/challenge") && request.postDataJSON().roomID) invitations++;
    });
    for (const dismiss of ["cancel", "escape", "outside"]) {
      await challenge.click();
      await expect(
        dialog.getByText("This will create a new room and invite Chat_Opponent."),
      ).toBeVisible();
      if (dismiss === "cancel") await dialog.getByRole("button", { name: "Cancel" }).click();
      if (dismiss === "escape") await page.keyboard.press("Escape");
      if (dismiss === "outside") await page.mouse.click(10, 100);
      await expect(dialog).toHaveCount(0);
      await expect(challenge).toBeEnabled();
      await expect(page).toHaveURL("/");
    }
    expect(roomsCreated).toBe(0);
    expect(invitations).toBe(0);
    await challenge.click();
    await expect(dialog).toBeVisible();
    await page.screenshot({ path: info.outputPath("104-desktop.png") });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: info.outputPath("104-mobile.png") });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(async (server) => {
      sessionStorage.setItem(
        `dashdevil-seat:${server}`,
        btoa(String.fromCharCode(...new Uint8Array(32).fill(1))),
      );
    }, backend);
    // Keep the recipient behind until they attempt a reciprocal challenge.
    const thread = /\/chat\/thread\/\d+\?/;
    await peer.route(thread, (route) =>
      route.fulfill({
        json: { messages: [], challenges: [], serverNow: Date.now(), pendingChallengeExpiresAt: 0 },
      }),
    );
    await peer.route("**/challenge", async (route) => {
      await peer.unroute(thread);
      await route.continue();
    });
    await dialog.getByRole("button", { name: "Go ahead" }).dblclick();
    await expect(page.getByTestId("room-code")).toBeVisible();
    await expect(page.getByText("Waiting for acceptance", { exact: true })).toBeVisible();
    expect(roomsCreated).toBe(1);
    expect(invitations).toBe(1);
    await expect(challenge).toBeDisabled();
    // The other thread has a nearly expired invitation outside the visible page.
    await page.getByRole("button", { name: "Back to conversations" }).click();
    await page.getByLabel("Search accounts").fill("Chat_Reserve");
    // Server clock is an hour ahead. No follow-up poll can clear the block.
    const serverNow = Date.now() + 3_600_000;
    await page.route(thread, (route) =>
      route.fulfill({
        json: {
          messages: [],
          challenges: [],
          serverNow,
          pendingChallengeExpiresAt: serverNow + 1000,
        },
      }),
    );
    await page.getByRole("button", { name: /Open conversation with Chat_Reserve/ }).click();
    await expect(challenge).toBeDisabled();
    await expect(challenge).toBeEnabled();
    await page.unroute(thread);
    await challenge.click();
    await expect(page.getByText("Waiting for acceptance", { exact: true })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(roomsCreated).toBe(1);
    expect(invitations).toBe(2);
    await peer.getByRole("button", { name: /Drag Race/ }).click();
    await peer.getByRole("button", { name: /Open chat/ }).click();
    await peer.getByRole("button", { name: "Challenge", exact: true }).click();
    await expect(peer.getByRole("alert")).toContainText("A challenge is already pending.");
    await expect(peer.getByRole("button", { name: "Accept challenge" })).toBeEnabled();
    await expect(peer.getByRole("button", { name: "Challenge", exact: true })).toBeDisabled();
    await expect(peer.getByTestId("room-code")).toHaveCount(0);
    await peer.getByRole("button", { name: "Accept challenge" }).click();
    await expect(peer.getByTestId("room-code")).toHaveText(/^\d{4}$/);
    await expect(page.getByText("Unavailable", { exact: true })).toBeVisible();
    await expect(challenge).toBeEnabled();
    await expect(peer.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(peer.getByRole("button", { name: "Challenge", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Close chat" }).click();
    await page.getByRole("button", { name: /Open chat/ }).click();
    await page.getByRole("button", { name: "Back to conversations" }).click();
    await expect(panel.getByRole("heading", { name: "Lobby opponent" })).toBeVisible();
    await info.attach("chat-desktop", { body: await page.screenshot(), contentType: "image/png" });
    await page.screenshot({ path: info.outputPath("issue67-chat-desktop.png") });
    await panel.getByRole("button", { name: /Open conversation with Chat_Opponent/ }).click();
    await panel.getByLabel("Message", { exact: true }).fill("Keep this draft");
    await page.getByRole("button", { name: "Mute sound" }).click();
    await page.getByRole("button", { name: "Ready", exact: true }).click();
    await peer.getByRole("button", { name: "Ready", exact: true }).click();
    await page.getByRole("button", { name: "Start round" }).click();
    await expect(page.getByTestId("countdown")).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Open chat/ })).toHaveCount(0);
    await expect(page.getByTestId("countdown")).toHaveCount(0);
    await page.keyboard.press("Escape");
    const menu = page.getByRole("dialog", { name: "Race menu" });
    await expect(menu.getByRole("button")).toHaveText(["Resume", "Leave"]);
    await expect(menu.getByRole("button", { name: "Resume" })).toBeFocused();
    await expect(panel).toHaveCount(0);
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    // Delivery continues while every chat surface is hidden.
    await peer.evaluate(
      async ({ server, authorization }) => {
        const options = {
          method: "POST",
          credentials: "omit" as const,
          headers: { "Content-Type": "application/json", Authorization: authorization },
        };
        const state = await (
          await fetch(`${server}/api/account/chat/sync`, {
            ...options,
            body: JSON.stringify({ activity: "Playing", client: "browser-test" }),
          })
        ).json();
        await fetch(`${server}/api/account/chat/thread/${state.acquaintances[0].id}`, {
          ...options,
          body: JSON.stringify({ text: "Delivered during gameplay", key: "gameplay-message" }),
        });
      },
      await authenticatedFixture(peer),
    );
    await peer.keyboard.press("Escape");
    await peer.getByRole("button", { name: "Leave", exact: true }).click();
    await peer.getByRole("button", { name: "Confirm leave", exact: true }).click();
    // Frozen final scene precedes the result boundary.
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "Round Over", exact: true })).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Open chat|Enable sound/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Return to Lobby" }).click();
    await expect(page.getByRole("button", { name: "Enable sound" })).toBeVisible();
    await expect(panel).toHaveCount(0);
    const openChat = page.getByRole("button", { name: /Open chat/ });
    await expect(openChat).toContainText("1");
    await openChat.click();
    await expect(panel.getByLabel("Message", { exact: true })).toHaveValue("Keep this draft");
    await expect(panel.getByText("Delivered during gameplay", { exact: true })).toBeVisible();
    await panel.getByLabel("Message", { exact: true }).fill("Chat works back in the lobby");
    await panel.getByLabel("Message", { exact: true }).press("Enter");
    await expect(panel.getByText("Chat works back in the lobby", { exact: true })).toBeVisible();

    await page.evaluate(
      async ({ server, authorization }) => {
        const options = {
          method: "POST",
          credentials: "omit" as const,
          headers: { "Content-Type": "application/json", Authorization: authorization },
        };
        const state = await (
          await fetch(`${server}/api/account/chat/sync`, {
            ...options,
            body: JSON.stringify({ activity: "Active", client: "rate-test" }),
          })
        ).json();
        for (let i = 0; i < 28; i++)
          await fetch(`${server}/api/account/chat/thread/${state.acquaintances[0].id}`, {
            ...options,
            body: JSON.stringify({ text: "Rate budget", key: `budget-${i}` }),
          });
      },
      await authenticatedFixture(page),
    );
    await panel.getByLabel("Message", { exact: true }).fill("Over budget");
    await panel.getByLabel("Message", { exact: true }).press("Enter");
    await expect(panel.getByRole("alert")).toContainText("Too many messages");
    await page.waitForResponse(
      (response) =>
        response.url().includes("/chat/thread/") && response.request().method() === "GET",
    );
    await expect(panel.getByRole("alert")).toContainText("Too many messages");
    await page.getByRole("button", { name: "Close chat" }).click();
    await page.getByRole("button", { name: "Leave", exact: true }).click();
    await page.getByRole("button", { name: "Confirm leave", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: /Long Drive/ }).click();
    await expect(page.getByRole("button", { name: /Open chat/ })).toHaveCount(0);
    await expect(panel).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("retrying challenge on the same screen after room creation fails", async ({ page }) => {
  await page.goto("/");
  await loginTestAccount(page);
  await createAccount(page, "Retry_Racer");
  // Use a fresh sender since the delivery test exhausts the admin's message budget.
  await page.context().clearCookies();
  await page.reload();
  await loginDriver(page, "Retry_Racer");
  await page.getByRole("button", { name: /Open chat/ }).click();
  await page.getByLabel("Search accounts").fill("Test_Driver");
  await page.getByRole("button", { name: /Open conversation with Test_Driver/ }).click();
  const challenge = page.getByRole("button", { name: "Challenge", exact: true });
  const confirm = page.getByRole("button", { name: "Go ahead" });
  await page.route(/\/admission\?mode=/, (route) => route.abort(), { times: 1 });
  await challenge.click();
  await confirm.click();
  await expect(page.getByText(/Unable to connect/).first()).toBeVisible();
  await expect(challenge).toBeEnabled();
  await challenge.click();
  await confirm.click();
  await expect(page.getByTestId("room-code")).toBeVisible();
  await expect(page.getByText("Waiting for acceptance", { exact: true })).toBeVisible();
});
