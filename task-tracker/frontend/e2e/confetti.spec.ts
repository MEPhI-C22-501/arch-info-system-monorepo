import { demo } from './demo';
import { expect, test } from '@playwright/test';
import type { Status } from '../src/api';

test('confetti follows a confirmed completion and respects reduced motion', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/api/v1/statuses', async route => {
    const response = await route.fetch();
    const statuses: Status[] = await response.json();
    await route.fulfill({ response, json: statuses.map(status =>
      status.category === 'COMPLETED' ? { ...status, name: 'Готово к выпуску' } : status) });
  });
  await page.goto('/backlog');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  await page.getByRole('button', { name: '＋ Создать элемент' }).click();
  const title = `Проверка завершения ${Date.now()}`;
  await page.getByLabel('Название', { exact: true }).fill(title);
  await page.getByRole('dialog').getByPlaceholder('Начните вводить название…').fill(demo.epic);
  await page.getByRole('button', { name: 'Эпик · ' + demo.epic, exact: true }).click();
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Карточка рабочего элемента' });
  await expect(dialog.getByRole('heading', { name: title })).toBeVisible();
  const itemPath = `**/api/v1${new URL(page.url()).pathname}`;
  const bursts = await page.evaluateHandle(() => {
    const log: Element[] = [];
    new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof Element && node.matches('.completion-confetti')) log.push(node);
      }
    }).observe(document.body, { childList: true });
    return log;
  });
  const count = () => bursts.evaluate(log => log.length);
  const effect = page.locator('.completion-confetti');
  const done = 'Готово к выпуску';
  const save = dialog.getByRole('button', { name: 'Сохранить изменения' });
  await dialog.getByRole('combobox', { name: 'Статус', exact: true }).selectOption({ label: done });
  expect(await count()).toBe(0);
  await save.click();
  await expect.poll(count).toBe(1);
  await expect(effect).toHaveCSS('pointer-events', 'none');
  await expect(effect).toHaveCount(0);
  await Promise.all([page.waitForResponse(r => r.request().method() === 'PATCH'), save.click()]);
  await dialog.press('Escape');

  const checkbox = page.getByRole('checkbox', { name: `Выбрать ${title}`, exact: true });
  const bulk = page.locator('.bulk-actions');
  for (const status of ['На проверке', done, 'На проверке']) {
    await checkbox.check();
    await bulk.getByLabel('Новое значение').selectOption({ label: status });
    await bulk.getByRole('button', { name: 'Применить' }).click();
    await expect(checkbox).not.toBeChecked();
    await expect(page.locator('.table-panel tr').filter({ has: checkbox }).locator('[data-label="Статус"]')).toHaveText(status);
  }
  expect(await count()).toBe(2);
  await page.getByRole('navigation').getByRole('button', { name: 'Канбан-доска' }).click();
  const card = page.getByRole('group', { name: title, exact: true });
  const menu = card.getByRole('combobox', { name: /Переместить/ });
  const doneColumn = page.locator('.board-column[data-category="COMPLETED"]');
  await page.route(itemPath, route => route.fulfill({ status: 409, json: {} }), { times: 1 });
  await menu.selectOption({ label: done });
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await count()).toBe(2);

  if (testInfo.project.name === 'desktop') {
    await card.scrollIntoViewIfNeeded();
    const [source, target] = await Promise.all([card.boundingBox(), doneColumn.boundingBox()]);
    if (!source || !target) throw new Error('Board drag targets must be visible');
    // Drop beside the card even when earlier runs have filled the column above it.
    const y = Math.max(2, Math.min(target.height - 2, source.y - target.y + 12));
    await card.dragTo(doneColumn, { sourcePosition: { x: 12, y: 12 }, targetPosition: { x: 6, y }, steps: 12 });
  } else {
    await menu.selectOption({ label: done });
  }
  await expect(doneColumn.getByRole('group', { name: title })).toBeVisible();
  await expect.poll(count).toBe(3);
  const backToReview = async () => {
    await menu.selectOption({ label: 'На проверке' });
    await expect(doneColumn.getByRole('group', { name: title })).toHaveCount(0);
  };
  await backToReview();
  await card.press('ArrowRight');
  await expect(doneColumn.getByRole('group', { name: title })).toBeVisible();
  await expect.poll(count).toBe(4);
  await backToReview();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await card.press('ArrowRight');
  await expect(doneColumn.getByRole('group', { name: title })).toBeVisible();
  expect(await count()).toBe(4);
});
