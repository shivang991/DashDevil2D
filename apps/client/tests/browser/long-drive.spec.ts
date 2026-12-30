import { expect, test } from "@playwright/test";

const origin = "http://127.0.0.1:4173";

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
  { width: 280, height: 568 },
]) {
  test(`compact Long Drive controls and fixed world at ${viewport.width}×${viewport.height}`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ viewport, hasTouch: viewport.width !== 1280 });
    const page = await context.newPage();
    try {
      await page.clock.install();
      await page.goto(`${origin}/long-drive`);
      const canvas = page.locator("canvas");
      const pause = page.getByRole("button", { name: "Pause", exact: true });
      await expect(pause).toBeDisabled();
      const title = page.getByRole("heading", { name: "Long Drive", exact: true });
      await expect(title).toBeVisible();
      expect(await title.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      await page.clock.runFor(5100);
      await expect(pause).toBeEnabled();
      const dimensions = await canvas.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { width: element.width, height: element.height, ratio: rect.width / rect.height };
      });
      expect(dimensions.width).toBe(560);
      expect(dimensions.height).toBe(600);
      expect(dimensions.ratio).toBeCloseTo(14 / 15, 2);
      await page.screenshot({ path: testInfo.outputPath("playing.png") });
      await pause.click();
      const menu = page.getByRole("region", { name: "Game paused", exact: true });
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("button")).toHaveText(["Resume Game"]);
      await expect(page.getByRole("button", { name: "Mute sound", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Open chat", exact: true })).toHaveCount(0);
      await expect(menu).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath("paused.png") });
      await page.getByRole("button", { name: "Play", exact: true }).click();
      await expect(menu).toHaveCount(0);
      await expect(canvas).toBeFocused();
      await page.keyboard.press("Space");
      await expect(menu).toBeVisible();
      await menu.getByRole("button", { name: "Resume Game", exact: true }).click();
      await expect(canvas).toBeFocused();
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await expect(menu).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await menu.getByRole("button", { name: "Resume Game", exact: true }).click();
      await expect(menu).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
}

test("game over exposes restart and disables pause", async ({ page }) => {
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await page.clock.install();
  await page.goto(`${origin}/long-drive`);
  await expect(page.locator("canvas")).toBeFocused();
  for (const key of ["ArrowUp", "ArrowLeft", "ArrowRight", " "]) {
    expect(
      await page
        .locator("canvas")
        .evaluate(
          (canvas, key) =>
            canvas.dispatchEvent(
              new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
            ),
          key,
        ),
    ).toBe(false);
  }
  await page.clock.runFor(20000);
  const result = page.getByRole("region", { name: "Game over", exact: true });
  await expect(result).toBeVisible();
  await expect(page.getByRole("banner", { name: "App controls" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeDisabled();
  await expect(result.getByRole("button")).toHaveText(["Restart Game"]);
  for (const [width, height] of [
    [800, 450],
    [620, 349],
    [640, 360],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(result.getByRole("button")).toBeInViewport({ ratio: 1 });
    expect(
      await result.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      ),
    ).toBe(true);
  }
  await result.getByRole("button", { name: "Restart Game", exact: true }).click();
  await expect(page.getByRole("status", { name: "Countdown", exact: true })).toHaveText("3");
});
