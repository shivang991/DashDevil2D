import { loginTestAccount } from "./account-helpers";
import { test, expect } from "@playwright/test";

test("two React participants adopt host mode, ready and share a physics-free countdown before playable Road Rage", async ({
  browser,
  baseURL,
}, info) => {
  const contexts = await Promise.all([
    browser.newContext({ baseURL }),
    browser.newContext({ baseURL }),
  ]);
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  try {
    for (const page of pages) {
      await page.goto("/");
      await loginTestAccount(page);
      await page.reload();
      await expect(page.getByText("Test_Driver", { exact: true })).toBeVisible();
    }
    await pages[0].getByRole("button", { name: /Road Rage/ }).click();
    await pages[0].getByRole("button", { name: "Create Room", exact: true }).click();
    await expect(pages[0].getByTestId("connection-state")).toHaveText("Connected");
    const code = await pages[0].getByTestId("room-code").innerText();
    expect(code).toMatch(/^\d{4}$/);
    await pages[1].getByRole("button", { name: /Drag Race/ }).click();
    await pages[1].getByRole("button", { name: "Join Room", exact: true }).click();
    await pages[1].getByLabel("Room code").fill(code);
    await expect(pages[1].getByRole("button", { name: "Join Room", exact: true })).toBeEnabled();
    await pages[1].getByLabel("Room code").press("Enter");
    await expect(pages[1].getByTestId("connection-state")).toHaveText("Connected");
    await expect(pages[1].getByTestId("selected-mode")).toHaveText("Road Rage");
    for (const page of pages)
      await expect(
        page
          .getByRole("listitem")
          .filter({ hasText: "(You)" })
          .getByTitle("Test_Driver", { exact: true }),
      ).toBeVisible();
    await expect(pages[1].getByRole("button", { name: "Road Rage", exact: true })).toBeDisabled();
    await info.attach("lobby.png", { body: await pages[0].screenshot(), contentType: "image/png" });
    await pages[0].getByRole("button", { name: "Ready", exact: true }).click();
    await pages[1].getByRole("button", { name: "Ready", exact: true }).click();
    await expect(pages[0].getByRole("button", { name: "Start round" })).toBeEnabled();
    await pages[0].getByRole("button", { name: "Start round" }).click();
    await expect(pages[1].getByTestId("countdown")).toBeVisible();
    await expect(pages[0].getByTestId("countdown")).toBeVisible();
    await info.attach("countdown.png", {
      body: await pages[0].screenshot(),
      contentType: "image/png",
    });
    // Platform visibility fixture: real UI and transport handling; this is not
    // evidence of OS/browser background-tab scheduling or supported-release coverage.
    await pages[1].evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    for (const page of pages) {
      await expect(
        page.getByText("Countdown cancelled. Both players must ready again."),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Ready", exact: true })).toBeVisible();
    }
    await pages[1].evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await pages[0].getByRole("button", { name: "Ready", exact: true }).click();
    await pages[1].getByRole("button", { name: "Ready", exact: true }).click();
    await expect(pages[0].getByRole("button", { name: "Start round" })).toBeEnabled();
    await pages[0].getByRole("button", { name: "Start round" }).click();
    for (const page of pages) {
      await expect(page.getByTestId("countdown")).toContainText(/3|2|1/);
      await page.keyboard.press("ArrowUp");
      await expect(page.getByTestId("round-time")).toHaveText("0");
      const waiting = JSON.parse((await page.getByTestId("room-evidence").textContent())!);
      expect(
        waiting.cars.map((car: { progress: number; heldMask: number; effective: number }) => [
          car.progress,
          car.heldMask,
          car.effective,
        ]),
      ).toEqual([
        [0, 0, 0],
        [0, 0, 0],
      ]);
    }
    for (const page of pages) {
      await expect(page.getByRole("heading", { name: "Road Rage", exact: true })).toBeVisible();
      await expect(page.getByRole("img", { name: "Multiplayer race" })).toBeVisible();
      await expect
        .poll(async () => Number(await page.getByTestId("round-time").textContent()))
        .toBeGreaterThan(0);
      await expect(
        page.getByText("Countdown cancelled. Both players must ready again."),
      ).toHaveCount(0);
    }
    const evidence = await Promise.all(
      pages.map((page) =>
        page
          .getByTestId("room-evidence")
          .textContent()
          .then((value) => JSON.parse(value!)),
      ),
    );
    expect(evidence[0].startUs).toBe(evidence[1].startUs);
    expect(evidence[0].roundId).toBe(evidence[1].roundId);
    for (let i = 0; i < pages.length; i++) {
      expect(evidence[i].timeUs).toBeGreaterThan(0);
      expect(
        evidence[i].cars.map((car: { heldMask: number; effective: number }) => [
          car.heldMask,
          car.effective,
        ]),
      ).toEqual([
        [0, 0],
        [0, 0],
      ]);
      for (const car of evidence[i].cars)
        expect(car.progress).toBeCloseTo((evidence[i].timeUs / 1e6) * 400, 3);
      await info.attach(`room-seat-${i}.json`, {
        body: JSON.stringify({
          ...evidence[i],
          browser: await pages[i].evaluate(() => navigator.userAgent),
        }),
        contentType: "application/json",
      });
      await info.attach(`room-seat-${i}.png`, {
        body: await pages[i].screenshot(),
        contentType: "image/png",
      });
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("four-digit entry retains leading zeros after an admission error", async ({ page }) => {
  let submitted = "";
  page.on("request", (request) => {
    if (request.url().endsWith("/admission")) {
      // Inspect the actual binary request's literal room-code section, not a UI-only value.
      const bytes = request.postDataBuffer();
      if (bytes) submitted = bytes.subarray(12, 16).toString();
    }
  });
  await page.goto("/");
  await loginTestAccount(page);
  await page.getByRole("button", { name: /Drag Race/ }).click();
  await page.getByRole("button", { name: "Join Room", exact: true }).click();
  await page.getByLabel("Room code").fill("0042");
  await expect(page.getByRole("button", { name: "Join Room", exact: true })).toBeEnabled();
  await page.getByLabel("Room code").press("Enter");
  await expect(page.getByRole("alert").first()).toContainText("Room not found");
  await page.getByRole("button", { name: "Join Room", exact: true }).click();
  await expect(page.getByLabel("Room code")).toHaveValue("0042");
  expect(submitted).toBe("0042");
});

test("storage denial retains the account name across entry, admission and return", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("Storage denied");
      },
    });
  });
  await page.goto("/");
  await loginTestAccount(page);
  const name = await page.getByText("Test_Driver", { exact: true }).innerText();
  await page.getByRole("button", { name: /Road Rage/ }).click();
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(
    page.getByRole("listitem").filter({ hasText: "(You)" }).getByTitle(name, { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await page.getByRole("button", { name: "Confirm leave", exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
});

test("host mode changes clear readiness and a reloaded tab recovers its authenticated seat", async ({
  browser,
  baseURL,
}, info) => {
  const contexts = await Promise.all([
    browser.newContext({ baseURL }),
    browser.newContext({ baseURL }),
  ]);
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  try {
    for (const page of pages) {
      await page.goto("/");
      await loginTestAccount(page);
      await page.getByRole("button", { name: /Drag Race/ }).click();
    }
    await pages[0].getByRole("button", { name: "Create Room", exact: true }).click();
    await expect(pages[0].getByTestId("connection-state")).toHaveText("Connected");
    const code = await pages[0].getByTestId("room-code").innerText();
    await pages[1].getByRole("button", { name: "Join Room", exact: true }).click();
    await pages[1].getByLabel("Room code").fill(code);
    await pages[1].getByRole("button", { name: "Join Room", exact: true }).click();
    await expect(pages[1].getByTestId("connection-state")).toHaveText("Connected");
    for (const page of pages)
      await page.getByRole("button", { name: "Ready", exact: true }).click();
    await expect(pages[0].getByRole("button", { name: "Start round" })).toBeEnabled();
    await pages[0].getByRole("button", { name: "Road Rage", exact: true }).click();
    for (const page of pages) {
      await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
      await expect(page.getByRole("button", { name: "Ready", exact: true })).toBeVisible();
    }
    const original = JSON.parse(
      (await pages[1].getByTestId("room-evidence").textContent())!,
    ).identity;
    await pages[1].reload();
    await expect(pages[1].getByTestId("connection-state")).toHaveText("Connected");
    await expect(pages[1].getByTestId("room-code")).toHaveText(code);
    const recovered = JSON.parse(
      (await pages[1].getByTestId("room-evidence").textContent())!,
    ).identity;
    expect(recovered.seatSession).toBe(original.seatSession);
    expect(recovered.pairGeneration).toBeGreaterThan(original.pairGeneration);
    for (const page of pages)
      await page.getByRole("button", { name: "Ready", exact: true }).click();
    await expect(pages[0].getByRole("button", { name: "Start round" })).toBeEnabled();
    await pages[0].getByRole("button", { name: "Start round" }).click();
    await expect(pages[0].getByTestId("countdown")).toBeVisible();
    await pages[0].getByRole("button", { name: "Leave", exact: true }).click();
    await expect(pages[0].getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await pages[0].getByRole("button", { name: "Cancel", exact: true }).press("Escape");
    await expect(pages[0].getByRole("dialog", { name: "Leave room?" })).toHaveCount(0);
    await expect(pages[0].getByTestId("countdown")).toBeVisible();
    await pages[0].getByRole("button", { name: "Leave", exact: true }).click();
    await pages[0].getByRole("button", { name: "Confirm leave", exact: true }).click();
    await expect(
      pages[1].getByText("Countdown cancelled. Both players must ready again."),
    ).toBeVisible();
    await expect(pages[1].getByLabel("Multiplayer mode")).toBeVisible();
    await info.attach("recovery-identities.json", {
      body: JSON.stringify({ original, recovered }),
      contentType: "application/json",
    });
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test("readiness stays pending until its own command reply despite a room-state broadcast", async ({
  page,
  browser,
  baseURL,
}) => {
  let waitingReply: (() => void) | undefined;
  let sequence = 0;
  await page.routeWebSocket("**/room?ticket=*", (route) => {
    const server = route.connectToServer();
    route.onMessage((message) => {
      // v1 wire offsets: prefix/type 5, Identity 13, sequence 4,
      // revision 4, command 1. Hold only a Ready command's explicit reply.
      if (Buffer.isBuffer(message) && message[4] === 6 && message[26] === 1)
        sequence = message.readUInt32BE(18);
      server.send(message);
    });
    server.onMessage((message) => {
      if (Buffer.isBuffer(message) && message[4] === 21 && message.readUInt32BE(18) === sequence)
        waitingReply = () => route.send(message);
      else route.send(message);
    });
  });
  await page.goto("/");
  await loginTestAccount(page);
  await page.getByRole("button", { name: /Drag Race/ }).click();
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
  await expect(page.getByRole("button", { name: "Ready", exact: true })).toBeDisabled();
  const peer = await browser.newPage({ baseURL });
  try {
    await peer.goto("/");
    await loginTestAccount(peer);
    await peer.getByRole("button", { name: /Drag Race/ }).click();
    await peer.getByRole("button", { name: "Join Room", exact: true }).click();
    await peer.getByLabel("Room code").fill(await page.getByTestId("room-code").innerText());
    await peer.getByLabel("Room code").press("Enter");
    await page.bringToFront();
    await page.getByRole("button", { name: "Ready", exact: true }).click();
    await expect.poll(() => Boolean(waitingReply)).toBe(true);
    await expect(page.getByText("Confirming readiness…", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel Ready", exact: true })).toBeDisabled();
    waitingReply!();
    await expect(page.getByRole("button", { name: "Cancel Ready", exact: true })).toBeEnabled();
  } finally {
    await peer.close();
  }
});

test("room recovery corrects URL; Back cancel retains seat and confirm explicitly leaves", async ({
  page,
}) => {
  await page.goto("/");
  await loginTestAccount(page);
  await page.getByRole("button", { name: /Road Rage/ }).click();
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
  const code = await page.getByTestId("room-code").innerText();
  await page.goto("/multiplayer/drag-race");
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
  await expect(page).toHaveURL(/\/multiplayer\/road-rage$/);
  await expect(page.getByTestId("room-code")).toHaveText(code);
  // The corrected URL replaces the wrong entry; Back restores the earlier document.
  await page.goBack();
  await expect(page).toHaveURL(/\/multiplayer\/road-rage$/);
  await expect(page.getByTestId("room-code")).toHaveText(code);
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Leave room?" })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByTestId("room-code")).toHaveText(code);
  await page.goBack();
  await page.getByRole("button", { name: "Confirm leave", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page.getByRole("button", { name: "Create Room", exact: true })).toBeEnabled();
  await expect(page.getByTestId("room-code")).toHaveCount(0);
});

test("expired saved seat explains failure and permits creating a fresh room", async ({ page }) => {
  await page.goto("/");
  await loginTestAccount(page);
  await page.goto("/multiplayer/road-rage");
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
  const credentials = await page.evaluate(() =>
    Object.entries(sessionStorage).filter(([key]) => key.startsWith("dashdevil-seat:")),
  );
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await page.getByRole("button", { name: "Confirm leave", exact: true }).click();
  await page.evaluate((entries) => {
    for (const [key, value] of entries) sessionStorage.setItem(key, value);
  }, credentials);
  await page.reload();
  await expect(page.getByRole("alert")).toContainText(/expired|rejected/i);
  await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).some((key) => key.startsWith("dashdevil-seat:")),
    ),
  ).toBe(false);
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
});

test("unreachable recovery expires credentials and returns to the requested start screen", async ({
  page,
}) => {
  test.setTimeout(25000);
  await page.goto("/");
  await loginTestAccount(page);
  await page.goto("/multiplayer/road-rage");
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
  await page.route("**/admission", (route) => route.abort("failed"));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Room recovery expired", { timeout: 20000 });
  await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
  await expect(page.getByRole("button", { name: "Create Room", exact: true })).toBeEnabled();
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).some((key) => key.startsWith("dashdevil-seat:")),
    ),
  ).toBe(false);
  await page.unroute("**/admission");
  await page.getByRole("button", { name: "Create Room", exact: true }).click();
  await expect(page.getByTestId("connection-state")).toHaveText("Connected");
});
