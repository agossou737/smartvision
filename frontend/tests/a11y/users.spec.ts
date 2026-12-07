import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

test.use({ storageState: "playwright/.auth/super-admin.json" });

async function blocking(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  return results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
}

for (const [screen, route] of Object.entries({ "ECR-009": "/users", "ECR-010": "/audit" })) {
  test(`${screen} has no serious accessibility violation`, async ({ page }) => {
    await page.goto(route);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await page.getByRole("table").or(page.getByText(/Aucun/)).first().waitFor();
    const found = await blocking(page);
    expect(found, JSON.stringify(found, null, 2)).toEqual([]);
  });
}

test("ECR-009 grants sheet has no serious accessibility violation", async ({ page }) => {
  await page.goto("/users");
  await page.getByRole("button", { name: /^Droits de / }).first().click();
  await page.getByRole("dialog").waitFor();
  const found = await blocking(page);
  expect(found, JSON.stringify(found, null, 2)).toEqual([]);
});
