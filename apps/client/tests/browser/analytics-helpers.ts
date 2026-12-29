import { expect, type Page } from "@playwright/test";
import { managedUsers } from "../../src/stories/accountFixtures";
import { overview } from "../../src/stories/analyticsFixtures";

export async function openAnalytics(page: Page) {
  await page.route("**/__transport-config", (route) =>
    route.fulfill({ json: { server: new URL(route.request().url()).origin } }),
  );
  await page.route("**/api/account", (route) => route.fulfill({ json: managedUsers[0] }));
  await page.route("**/api/account/admin/users", (route) =>
    route.fulfill({ json: { users: managedUsers } }),
  );
  await page.route("**/api/account/admin/analytics/overview**", (route) =>
    route.fulfill({ json: overview }),
  );
  await page.goto(`http://127.0.0.1:${process.env.DASH_TEST_PORT ?? "4173"}/admin`);
  await expect(page.getByRole("heading", { name: /Users/ })).toBeVisible();
  await page.getByRole("button", { name: "Analytics", exact: true }).click({ timeout: 4000 });
  await expect(page.getByText("Active racers", { exact: true })).toBeVisible();
}
