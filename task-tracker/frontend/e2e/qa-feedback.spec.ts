import { expect, test } from '@playwright/test';

test('linked bug shows both statuses and displays the QA comment once as text', async ({ page, request }, testInfo) => {
  const token = await request.post(process.env.TRACKER_E2E_TOKEN_URL ||
    'http://localhost:8081/realms/arch-info-system/protocol/openid-connect/token', {
    form: { grant_type: 'client_credentials', client_id: 'testing-client',
      client_secret: process.env.TRACKER_E2E_TESTING_SECRET || 'testing-dev-only' },
  });
  expect(token.ok()).toBeTruthy();
  const headers = { Authorization: 'Bearer ' + (await token.json()).access_token };
  const externalDefectId = 'DEF-' + crypto.randomUUID();
  const bug = await request.post('/api/v1/bugs', { headers, data: {
    externalSource: 'qa-system', externalDefectId, title: 'Проверка QA', description: 'Обратная связь',
    severity: 'medium', environment: 'demo', testCaseUrl: 'https://example.org/cases/1',
  } });
  expect(bug.status()).toBe(201);
  const endpoint = '/api/v1/bugs/qa-system/' + externalDefectId;
  const anonymous = await request.put(endpoint + '/status', {
    headers: { Cookie: 'session=demo' }, data: { qaStatus: 'NEW', updatedAt: new Date().toISOString() },
  });
  expect(anonymous.status()).toBe(401);
  const status = await request.put(endpoint + '/status', { headers, data: { qaStatus: 'READY_FOR_TEST', updatedAt: new Date().toISOString() } });
  expect(status.ok()).toBeTruthy();
  const body = 'Проверено <b>вручную</b>';
  const comment = { headers, data: { authorId: 'QA', body } };
  const first = await request.put(endpoint + '/comments/C-1', comment);
  const retry = await request.put(endpoint + '/comments/C-1', comment);
  expect(first.ok() && retry.ok()).toBeTruthy();
  expect(await retry.json()).toEqual(await first.json());
  await page.goto((await bug.json()).workItemUrl);
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  const card = page.getByRole('dialog');
  await expect(card.getByLabel('Статус разработки')).toBeVisible();
  await expect(card.getByText('Готов к проверке')).toBeVisible();
  await card.screenshot({ path: testInfo.outputPath('qa-status.png') });
  await card.getByRole('tab', { name: 'Комментарии' }).click();
  await expect(card.getByText(body, { exact: true })).toHaveCount(1);
  await expect(card.getByText(/Из QA ·/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Удалить', exact: true })).toHaveCount(0);
});
