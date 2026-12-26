import { expect, test } from '@playwright/test';

test('mock Arrow stream supports frequency selection, window changes and pause/resume', async ({ page }) => {
  await page.goto('/pulse-detail?mock=1');
  await expect(page.getByRole('heading', { name: /Detailansicht/ })).toBeVisible();
  await expect(page.locator('canvas[aria-label="Pulsdetail ueber TOA"]')).toBeVisible();
  await expect(page.locator('.stats strong').first()).toHaveText(/^[1-9]\d*$/, { timeout: 10_000 });

  await page.getByRole('button', { name: 'Frequenzbereich' }).click();
  const frequencyFrom = page.getByRole('spinbutton', { name: 'Von (MHz)', exact: true });
  const frequencyTo = page.getByRole('spinbutton', { name: 'Bis (MHz)', exact: true });
  await expect(frequencyFrom).toBeVisible();
  await frequencyTo.fill('9300');
  await frequencyTo.dispatchEvent('change');
  await expect(page.getByRole('alert')).toBeVisible();

  await page.getByLabel('Zeitfenster').selectOption('500');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Live fortsetzen' })).toBeVisible();
  await page.getByRole('button', { name: 'Live fortsetzen' }).click();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
});
