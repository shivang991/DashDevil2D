import { test, expect, type Page } from "@playwright/test";
import { loginTestAccount } from "./account-helpers";

const startRound = (page: Page) => page.getByRole("button", { name: "Start round" });
const botSeat = (page: Page) =>
  page.locator("li").filter({ has: page.getByRole("button", { name: "Remove Bot" }) });

async function playRound(page: Page, mode: string, bot: string, recover = false) {
  await startRound(page).click();
  await expect(page.getByTestId("countdown")).toBeVisible();
  await expect(page.getByRole("heading", { name: mode })).toBeVisible();
  await expect(page.getByRole("img", { name: "Multiplayer race" })).toBeVisible();
  await expect(page.getByText("BOT", { exact: true })).toBeVisible();
  if (recover) {
    await expect
      .poll(async () => Number(await page.getByTestId("round-time").textContent()))
      .toBeGreaterThan(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: mode })).toBeVisible();
  }
  const results = page.getByRole("dialog", { name: "Round Over" });
  await expect(results).toBeVisible({ timeout: 15000 });
  await expect(results.getByRole("list", { name: "Finishing order" })).toContainText(bot);
  await expect(results.getByText("BOT", { exact: true })).toBeVisible();
  await results.getByRole("button", { name: "Return to Lobby" }).click();
  await expect(botSeat(page).getByTitle(bot, { exact: true })).toBeVisible();
}

test("guests resume a bot lobby, play both modes, and keep the bot for a rematch", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.goto("/");
  await page.getByRole("button", { name: /Drag Race/ }).click();
  await expect(page.getByText("Guest", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Login to join devils" })).toBeDisabled();
  await page.getByRole("button", { name: "Create Room" }).click();
  await expect(page.getByTestId("room-code")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open chat" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ready", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Summon Bot" }).click();
  await expect(botSeat(page).getByText("(Bot)", { exact: true })).toBeVisible();
  const name = (await botSeat(page).locator("[title]").first().getAttribute("title"))!;
  await page.reload();
  await expect(botSeat(page).getByTitle(name, { exact: true })).toBeVisible();
  await playRound(page, "Drag Race", name, true);
  await playRound(page, "Drag Race", name);
  await page.getByRole("button", { name: "Road Rage", exact: true }).click();
  await expect(page.getByTestId("selected-mode")).toHaveText("Road Rage");
  await playRound(page, "Road Rage", name);
});

test("signed-in bot result appears in history and removing the bot opens the seat", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(60000);
  await page.goto("/");
  await loginTestAccount(page);
  await page.getByRole("button", { name: /Road Rage/ }).click();
  await page.getByRole("button", { name: "Create Room" }).click();
  const code = await page.getByTestId("room-code").innerText();
  await page.getByRole("button", { name: "Summon Bot" }).click();
  const name = (await botSeat(page).locator("[title]").first().getAttribute("title"))!;
  await playRound(page, "Road Rage", name);
  await page.getByRole("button", { name: "Drag Race", exact: true }).click();
  await expect(page.getByTestId("selected-mode")).toHaveText("Drag Race");
  await playRound(page, "Drag Race", name);
  await page.getByRole("button", { name: "Remove Bot" }).click();
  await expect(page.getByRole("button", { name: "Summon Bot" })).toBeVisible();

  const visitorContext = await browser.newContext({ baseURL });
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto("/");
    await loginTestAccount(visitor);
    await visitor.getByRole("button", { name: /Drag Race/ }).click();
    await visitor.getByRole("button", { name: "Join Room", exact: true }).click();
    await visitor.getByRole("textbox", { name: "Room code" }).fill(code);
    await visitor.getByRole("textbox", { name: "Room code" }).press("Enter");
    await expect(visitor.getByTestId("room-code")).toHaveText(code);
  } finally {
    await visitorContext.close();
  }
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await page.getByRole("button", { name: "Confirm leave" }).click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Race History" }).click();
  const history = page.getByRole("dialog", { name: "Race History" });
  const entries = history.getByRole("listitem").filter({ hasText: `vs ${name}` });
  for (const mode of ["Road Rage", "Drag Race"])
    await expect(entries.filter({ hasText: mode }).getByText("BOT", { exact: true })).toBeVisible();
});
