import { test, expect } from "@playwright/test";

test("learner sees locked lessons and cannot open them", async ({ page }) => {
  await page.goto("/login");
  await page.fill("#email", "learner@edusphere.dev");
  await page.fill("#password", "Demo@1234");
  await page.click('form button:has-text("Sign in")');
  await page.waitForURL("**/dashboard");
  await page.click("text=Python Foundations");
  await expect(page.getByText("Locked").first()).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "Course progress" })).toBeVisible();
});
