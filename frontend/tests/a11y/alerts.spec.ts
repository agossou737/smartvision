import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const routes = { "ECR-008": "/alerts", "ECR-008 filtered": "/alerts?status=NEW", "ECR-008 detail": "/alerts/1" };

for (const [screen, route] of Object.entries(routes)) {
  test(`${screen} has no serious accessibility violation`, async ({ page }) => {
    await page.goto(route);
    await page.getByRole("heading", { level: 1 }).waitFor();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
    expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
  });
}
