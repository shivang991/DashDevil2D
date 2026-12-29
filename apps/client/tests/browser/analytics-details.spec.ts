import { health, racer, rookie, player } from "../../src/stories/analyticsDetailsFixtures";
import { expect, test, type Page } from "@playwright/test";
import { openAnalytics } from "./analytics-helpers";

test("Game health separates pending rounds and explains concluded rounds", async ({ page }) => {
  await page.route("**/api/account/admin/analytics/health**", (route) =>
    route.fulfill({ json: health }),
  );
  await openAnalytics(page);
  await page.getByRole("button", { name: "Game health" }).click();
  await expect(page.getByText(/^60(\.0)?%$/)).toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  await expect(page.getByRole("row", { name: /Server restart/ })).toContainText("1");
  await expect(page.getByRole("row", { name: /Server lag/ })).toContainText("1");
  await expect(page.getByRole("row", { name: /Both disconnected/ })).toContainText("1");
});

async function rankings(page: Page) {
  await page.route("**/api/account/admin/analytics/players?**", (route) => {
    const rank = new URL(route.request().url()).searchParams.get("rank");
    return route.fulfill({
      json: {
        view: "players",
        group: "day",
        zone: "UTC",
        rank,
        players: rank === "winRate" ? [racer] : [racer, rookie],
      },
    });
  });
  await openAnalytics(page);
  await page.getByRole("button", { name: "Players", exact: true }).click();
}
test("Players shows missing data and restricts win rate rankings to eligible racers", async ({
  page,
}) => {
  await rankings(page);
  await expect(page.getByRole("row", { name: /Newcomer/ })).toContainText("—");
  await page.getByLabel("Rank by").selectOption("winRate");
  await expect(page.getByText(/10 decided or tied/)).toBeVisible();
  await expect(page.getByRole("row", { name: /Driver_Seven/ })).toContainText("40%");
  await expect(page.getByText("Newcomer")).toHaveCount(0);
});
test("Player history paginates and preserves leaderboard filters", async ({ page }) => {
  await page.route("**/api/account/admin/analytics/players/7?**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("mode") !== "drag-race" || query.get("range") !== "30d")
      return route.fulfill({ status: 400 });
    return route.fulfill({
      json:
        query.get("page") === "2"
          ? {
              ...player,
              page: 2,
              history: [
                {
                  at: Date.UTC(2026, 9, 4),
                  mode: "drag-race",
                  opponent: "Anonymous",
                  result: "Abandoned",
                  duration: null,
                },
              ],
            }
          : player,
    });
  });
  await rankings(page);
  await page.getByLabel("Date range").selectOption("30d");
  await page.getByRole("combobox", { name: "Mode", exact: true }).selectOption("drag-race");
  await page.getByLabel("Rank by").selectOption("wins");
  await page.getByRole("button", { name: "Driver_Seven" }).click();
  await expect(page.getByRole("heading", { name: "Driver_Seven" })).toBeVisible();
  await expect(page.getByText("Account age", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Race history" }).getByRole("row")).toHaveCount(21);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("row", { name: /Anonymous/ })).toContainText("—");
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Back to players" }).click();
  await expect(page.getByLabel("Date range")).toHaveValue("30d");
  await expect(page.getByRole("combobox", { name: "Mode", exact: true })).toHaveValue("drag-race");
  await expect(page.getByLabel("Rank by")).toHaveValue("wins");
});

test("Social reports only ordinary message counts and challenge acceptance by send date", async ({
  page,
}) => {
  const totals = { messages: 121, senders: 23, challenges: 8, acceptance: 0.375 };
  await page.route("**/api/account/admin/analytics/social**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.has("mode") || params.has("opponent")) return route.fulfill({ status: 400 });
    return route.fulfill({
      json: {
        ...totals,
        view: "social",
        group: "day",
        zone: "UTC",
        series: [{ at: Date.UTC(2026, 9, 1), ...totals }],
      },
    });
  });
  await openAnalytics(page);
  await page.getByRole("button", { name: "Social", exact: true }).click();
  await expect(page.getByText("121", { exact: true })).toBeVisible();
  await expect(page.getByText("23", { exact: true })).toBeVisible();
  await expect(page.getByText("8", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("37.5%", { exact: true })).toBeVisible();
  await expect(page.getByText(/challenge send date/i)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Mode" })).toHaveCount(0);
});
