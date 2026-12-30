import { test, expect } from "@playwright/test";
import { engagement, overview } from "../../src/stories/analyticsFixtures";
import { openAnalytics } from "./analytics-helpers";

test("admin starts on Users and can inspect Overview with changes and rolling windows", async ({
  page,
}) => {
  await openAnalytics(page);
  await expect(page.getByRole("button", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText("+100%", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("75%", { exact: true })).toBeVisible();
  await expect(page.getByText("24", { exact: true })).toBeVisible();
});

test("filters persist across navigation and refresh bypasses this admin's cache", async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date("2026-01-05T12:00:00Z"));
  const requests: URLSearchParams[] = [];
  page.on("request", (request) => {
    if (request.url().includes("analytics/overview"))
      requests.push(new URL(request.url()).searchParams);
  });
  await openAnalytics(page);
  const range = page.getByRole("combobox", { name: "Date range" });
  await expect(range).toHaveValue("7d");
  await range.selectOption("30d");
  await expect.poll(() => requests.at(-1)?.get("range")).toBe("30d");
  await expect(page.getByText("Active racers", { exact: true })).toBeVisible();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Users").click();
  await button("Analytics").click();
  await expect(range).toHaveValue("30d");
  await expect(page.getByText("Active racers", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(2);
  await button("Refresh").click();
  await expect.poll(() => requests.length).toBe(3);
  await button("Reset filters").click();
  await expect(range).toHaveValue("7d");
  await expect(page.getByText("Active racers", { exact: true })).toBeVisible();
  expect(requests).toHaveLength(3);
  await page.clock.setFixedTime(new Date("2026-01-05T12:01:00Z"));
  await button("Users").click();
  await button("Analytics").click();
  await expect.poll(() => requests.length).toBe(4);
});

test("Engagement shows eligible samples and lets admins narrow by mode and chart date", async ({
  page,
}) => {
  await page.route("**/api/account/admin/analytics/engagement**", (route) =>
    route.fulfill({ json: engagement }),
  );
  await openAnalytics(page);
  await page.getByRole("button", { name: "Engagement" }).click();
  await expect(page.getByText("Guest vs bot")).toBeVisible();
  await expect(page.getByText("Guest races over time")).toBeVisible();
  await expect(page.getByText("62.5%")).toBeVisible();
  await expect(page.getByText("12 eligible")).toBeVisible();
  await page.getByRole("button", { name: /Drag Race 91/ }).click();
  await expect(page.getByRole("combobox", { name: "Mode" })).toHaveValue("drag-race");
  const chart = page.getByRole("region", { name: "Racing activity" });
  await chart.getByText("Jan 5", { exact: true }).click();
  await expect(page.getByLabel("From", { exact: true })).toHaveValue("2026-01-05");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-01-05");
});

test("access loss clears previously cached analytics and another admin fetches fresh results", async ({
  page,
}) => {
  await openAnalytics(page);
  await page.route("**/api/account/admin/users", (route) =>
    route.fulfill({ status: 403, json: { error: "Admin access required" } }),
  );
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { id: 1, username: "Guest", admin: false, mustChangePassword: false } }),
  );
  await page.getByRole("button", { name: "Users", exact: true }).click();
  await page.getByRole("button", { name: "Refresh users", exact: true }).click();
  await expect(page.getByRole("button", { name: "Analytics", exact: true })).toHaveCount(0);
  await page.route("**/api/account", (route) =>
    route.fulfill({ json: { id: 2, username: "Admin2", admin: true, mustChangePassword: false } }),
  );
  await page.route("**/api/account/admin/users", (route) => route.fulfill({ json: { users: [] } }));
  await page.route("**/api/account/admin/analytics/overview**", (route) =>
    route.fulfill({ json: { ...overview, current: { ...overview.current, active: 77 } } }),
  );
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("button", { name: "Analytics", exact: true }).click();
  await expect(page.getByText("77", { exact: true })).toBeVisible();
});

test("analytics denial hides admin data even if the account refresh fails", async ({ page }) => {
  await openAnalytics(page);
  await page.route("**/api/account/admin/analytics/overview**", (route) =>
    route.fulfill({ status: 401, body: "Unauthorized" }),
  );
  await page.route("**/api/account", (route) => route.abort());
  const refresh = page.waitForRequest("**/api/account");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await refresh;
  await expect(page.getByRole("button", { name: "Analytics", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Admin", exact: true })).toHaveCount(0);
});
