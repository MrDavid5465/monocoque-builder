import { test, expect, devices } from '@playwright/test';
import { mockGraphQL } from './helpers/mock-gql';

// On a phone, `/` used to show the shell's menu instead of the app's
// landing page, so a device with a default dashboard no longer launched it.
// The landing page is now the app's RootComponent, which every layout runs.
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

test('a phone with a default dashboard launches it at /', async ({ page }) => {
  await mockGraphQL(page, {
    dashboardName: 'E2E Test',
    deviceDefaults: [{ deviceName: 'default', dash: 'E2E Test' }],
  });
  await page.goto('/');
  await expect(page).toHaveURL(/\/dashboards\/E2E%20Test\/show$/);
});

test('a phone with no default dashboard lands on the dashboards list', async ({ page }) => {
  await mockGraphQL(page);
  await page.goto('/');
  await expect(page).toHaveURL(/\/dashboards$/);
});
