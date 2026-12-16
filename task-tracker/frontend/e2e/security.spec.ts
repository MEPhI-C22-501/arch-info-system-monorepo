import { expect, test } from '@playwright/test';

test('anonymous API response carries a safe error, a Bearer challenge and a request ID', async ({ request }) => {
  const response = await request.get('/api/v1/me');
  expect(response.status()).toBe(401);
  const headers = response.headers();
  expect(headers['www-authenticate']).toBe('Bearer');
  expect(headers['x-correlation-id']).toBeTruthy();
  expect(headers['cache-control']).toContain('no-store');
  expect(headers['set-cookie']).toBeUndefined();
  expect(await response.json()).toEqual({
    correlationId: headers['x-correlation-id'],
    errors: [{ field: 'token', reason: 'unauthorized' }],
  });
});

test('authenticated spreadsheet is downloaded as a non-cacheable attachment', async ({ page }) => {
  await page.goto('/backlog');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  const [response, download] = await Promise.all([
    page.waitForResponse('**/api/v1/exports/work-items'),
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Экспорт .xlsx/ }).click(),
  ]);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  expect(response.headers()['content-disposition']).toContain('attachment');
  expect(download.suggestedFilename()).toBe('task-tracker.xlsx');
  expect(await download.failure()).toBeNull();
});
