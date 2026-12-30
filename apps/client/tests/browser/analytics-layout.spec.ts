import { test, expect } from "@playwright/test";
import { openAnalytics } from "./analytics-helpers";
import { racer } from "../../src/stories/analyticsDetailsFixtures";

test("analytics cards wrap and wide leaderboards scroll within a phone viewport", async ({
  page,
}, info) => {
  await page.route("**/api/account/admin/analytics/players?**", (route) =>
    route.fulfill({
      json: { view: "players", group: "day", zone: "UTC", rank: "races", players: [racer] },
    }),
  );
  await openAnalytics(page);
  await info.attach("overview", { body: await page.screenshot(), contentType: "image/png" });
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByText("Active racers", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await info.attach("phone", { body: await page.screenshot(), contentType: "image/png" });
  await page.getByRole("button", { name: "Players", exact: true }).click();
  const table = page.getByRole("table", { name: "Leaderboard" });
  await expect(table).toBeVisible();
  await table.getByRole("columnheader", { name: "Racing time" }).scrollIntoViewIfNeeded();
  await expect(table.getByRole("columnheader", { name: "Racing time" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});
