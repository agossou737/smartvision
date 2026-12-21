import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Browser session of a dev account of infra/keycloak/smart-vision-realm.json, saved once by tests/global-setup.ts. */
export const authFile = (account: string) => `playwright/.auth/${account}.json`;

export async function expectNoBlockingViolation(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
  return results.violations.filter((v) => v.impact === "moderate" || v.impact === "minor").map((v) => v.id);
}

/** Checks a reachable state at a phone and a desktop width: no horizontal overflow, a screenshot, axe. */
export async function checkState(page: Page, name: string) {
  const deferred = new Set<string>();
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    // a resize starts the vendored transitions (transition-all): shoot once they are done
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished)));
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(fits, `${name} overflows at ${width}px`).toBe(true);
    await page.screenshot({ path: `responsive-report/${name}-${width}.png`, fullPage: true });
    for (const id of await expectNoBlockingViolation(page)) deferred.add(id);
  }
  if (deferred.size) console.log(`${name}: moderate or minor axe findings: ${[...deferred].join(", ")}`);
}
