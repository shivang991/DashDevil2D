import { test, expect } from "@playwright/test";

test("guest menu offers both race modes, sign-in and Long Drive", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173");
  await expect(page.getByRole("button", { name: /Drag Race/ })).toBeEnabled();
  await expect(page.getByRole("button", { name: /Road Rage/ })).toBeEnabled();
  await page.getByRole("button", { name: /Drag Race/ }).click();
  await expect(page.getByRole("button", { name: "Create Room" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Login to join devils" })).toBeDisabled();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("Sign-in unavailable");
  await page.getByRole("button", { name: /Long Drive/ }).click();
  await expect(page.locator("canvas")).toBeVisible();
});
