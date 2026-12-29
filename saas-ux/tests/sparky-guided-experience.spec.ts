import { test, expect } from "@playwright/test";

const baseUrl = process.env.SPARKY_E2E_BASE_URL;
const storageState = process.env.SPARKY_E2E_STORAGE_STATE;
const connectedSite = process.env.SPARKY_E2E_CONNECTED_SITE;
const disconnectedSite = process.env.SPARKY_E2E_DISCONNECTED_SITE;

if (storageState) test.use({ storageState });

const connectedTest = baseUrl && storageState && connectedSite ? test : test.skip;
const disconnectedTest = baseUrl && storageState && disconnectedSite ? test : test.skip;

connectedTest("opens site health and existing WordPress tools on a small dark-mode screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("theme", "dark"));
  await page.goto(`${baseUrl}/en/dashboard/sites/${connectedSite}/wordpress-agent`);
  const guidance = page.getByRole("region", { name: /.+/ }).filter({ hasText: "Sparky, your website guide" });
  await expect(guidance).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
  const siteHealth = page.getByText("Site health overview", { exact: true });
  const details = siteHealth.locator("..");
  await expect(details).not.toHaveAttribute("open", "");
  await siteHealth.click();
  await expect(details).toHaveAttribute("open", "");
  const tools = page.getByText("Security policy, cleanup and change history", { exact: true });
  await tools.click();
  await expect(tools.locator("..")).toHaveAttribute("open", "");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

disconnectedTest("takes an unpaired site to the connection wizard without starting a change", async ({ page }) => {
  await page.goto(`${baseUrl}/en/dashboard/sites/${disconnectedSite}/wordpress-agent`);
  await page.getByRole("button", { name: "View connection steps" }).click();
  await expect(page.locator("#connection-card")).toBeFocused();
  await expect(page.getByRole("heading", { name: "Connect WordPress" })).toBeVisible();
});
