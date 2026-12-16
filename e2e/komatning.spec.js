import { test, expect } from '@playwright/test';
import { report, mockSupabase, skipOnboarding, openApp } from './support.js';

test('QR-länken /ko/berns öppnar snabbrapporten, och uppmätt kötid syns utan rapporter', async ({ page }) => {
  await skipOnboarding(page);
  await mockSupabase(page, [report('spy-bar', 6, 5, { venueName: 'Spy Bar' })]);
  await page.route('**/rest/v1/rpc/queue_live', (r) => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify([{ venue_id: 'berns', now_n: 4, wait_min: 12, wait_n: 5 }]) }));
  const errors = await openApp(page, '/ko/berns');
  await expect(page.locator('#qr-sheet')).toBeVisible();
  await expect(page.locator('#qr-vname')).toHaveText('Berns');
  expect(await page.evaluate(() => location.pathname)).toBe('/');
  await page.evaluate(() => window.closeQuickReport());
  await page.waitForTimeout(400);
  await page.evaluate(() => window.showScreen('explore'));
  await expect(page.locator('.erow', { hasText: /^Berns/ }).first().locator('.erow-hero')).toHaveText(/10–15\s*min/);
  await page.evaluate(() => window.openVenueCard(window.getVenueById('berns')));
  await expect(page.locator('#vc-meta')).toContainText('4 står i kö nu · uppmätt');
  expect(errors).toEqual([]);
});
