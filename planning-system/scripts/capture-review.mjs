// Run on a clean standalone demo with synthetic data.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const out = process.env.PLANNING_SCREENSHOTS;
assert.ok(out, 'Set PLANNING_SCREENSHOTS to an output directory');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const open = async screen => {
  await page.evaluate(id=>{location.hash=id},screen);
  await page.waitForFunction(id=>document.body.dataset.view===id,screen);
};
const role = async value => {
  const identity = page.waitForResponse(response => response.url().endsWith('/api/v1/me') && response.ok());
  await page.locator('#role').selectOption(value);
  assert.ok((await (await identity).json()).roles.includes(value));
  await page.waitForFunction(role => !pending && state.role === role, value);
};
const capture = (name, locator) => locator.screenshot({ path: join(out, `demo-${name}-detail.png`) });
const settled = () => page.waitForFunction(() => !pending);
const request = async action => {
  const response = page.waitForResponse(r => r.url().includes('/api/v1/') && r.request().method() !== 'GET');
  await action();
  const result = await response;
  assert.ok(result.ok(), await result.text());
  await settled();
};

try {
  await mkdir(out, { recursive: true });
  await page.goto(process.env.APP_URL || 'http://127.0.0.1:8080');
  await open('portfolio');
  await capture('project', page.locator('.project-card').first());
  await open('structure');
  await capture('structure', page.locator('.card').filter({ has: page.getByRole('heading', { name: 'Работы проекта' }) }));
  await open('conflicts');
  await capture('conflict', page.locator('#content'));
  await open('resources');
  await role('R-04');
  await page.locator('#availability-date').fill('2026-10-05');await page.locator('#availability-date').dispatchEvent('change');
  await page.locator('#resource-hours').fill('6');
  await request(() => page.locator('#save-resource-hours').click());
  await request(() => page.locator('#confirm-all-resources').click());
  await role('R-02');
  await open('approval');
  await request(() => page.locator('[data-action=submit]').click());
  await role('R-01');
  await request(() => page.locator('[data-action=approve]').click());
  await page.locator('[data-action=activate]').click();
  await request(() => page.locator('#confirm-yes').click());
  assert.match(await page.locator('.badge').first().innerText(), /ACTIVE/);
  await capture('active', page.locator('#content'));
  await role('R-02');
  await open('forecast');
  await request(() => page.locator('[data-action=forecast]').click());
  await page.getByText('20000 RUB', { exact: true }).waitFor();
  await capture('forecast', page.locator('#content'));
  await open('scenarios');
  await request(() => page.locator('[data-action=scenario]').click());
  await role('R-03');
  await open('gantt');
  await page.locator('#gantt-zoom').selectOption('day');
  await page.locator('[data-gantt-work][aria-label*="Приёмка"]').click();
  await page.locator('#gantt-start').fill('2026-10-12');
  await page.locator('#gantt-finish').fill('2026-10-12');
  await page.locator('#gantt-save').click();await request(() => page.locator('.move-preview .primary').click());
  await capture('gantt', page.locator('.card').filter({ has: page.getByRole('heading', { name: /Сроки работ/ }) }));
  await open('scenarios');
  await capture('scenario', page.locator('#content'));
} finally {
  await browser.close();
}
