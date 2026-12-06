import assert from 'node:assert/strict';
import { stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(`${process.env.DEMO_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require('playwright');
const password = process.env.DEMO_USER_PASSWORD;
const qaUrl = process.env.DEMO_QA_URL ?? 'http://localhost:8091';
const reportsUrl = process.env.DEMO_REPORTS_URL ?? 'http://localhost:8095';
const projectId = 'dddddddd-0000-0000-0000-000000000001';

async function login(page, url, user) {
  await page.goto(url);
  await page.getByRole('button', { name: 'Войти через Keycloak' }).click();
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
}

async function verifyQa(page) {
  const [catalog] = await Promise.all([
    page.waitForRequest(request =>
      request.method() === 'GET' && request.url().split('?')[0] === `${qaUrl}/api/v1/test-cases`,
    ),
    login(page, `${qaUrl}/test-cases`, 'lead'),
  ]);
  await page.getByRole('heading', { name: 'Тест-кейсы' }).waitFor();
  const authorization = await catalog.headerValue('authorization');
  assert.ok(authorization, 'QA не передал токен после входа');
  const call = async (method, path, data) => {
    const response = await page.request.fetch(`${qaUrl}/api/v1${path}`, { method, data, headers: { authorization } });
    assert.ok(response.ok(), `${method} ${path}: ${response.status()}`);
    return response.json();
  };
  const cases = await call('GET', '/test-cases?pageSize=1');
  await page.goto(`${qaUrl}/test-cases/${cases.items[0].id}`);
  const attachment = 'demo-attachment.log';
  await page.getByLabel('Добавить файл').setInputFiles({
    name: attachment,
    mimeType: 'text/plain',
    buffer: Buffer.alloc(2 * 1024 * 1024, 'a'),
  });
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: attachment, exact: true }).click(),
  ]);
  assert.equal(file.suggestedFilename(), attachment);
  assert.equal((await stat(await file.path())).size, 2 * 1024 * 1024);
  await page.getByRole('button', { name: `Удалить ${attachment}`, exact: true }).click();
  await page.getByRole('button', { name: attachment, exact: true }).waitFor({ state: 'hidden' });
  const suites = await call('GET', '/suites?purpose=ACCEPTANCE');
  const run = await call('POST', '/runs', { suiteId: suites.items[0].id, environment: 'dev', start: true });
  const results = await call('GET', `/runs/${run.id}/results?pageSize=100`);
  assert.ok(results.items.length >= 25, 'Ожидается приёмочный набор минимум из 25 кейсов');
  const [first, ...other] = results.items;
  const failed = await call('POST', `/runs/${run.id}/results/bulk-status`, {
    resultIds: [first.id], status: 'FAILED', comment: 'Демонстрационная проверка',
  });
  assert.equal(failed.changed, 1);
  await call('POST', `/runs/${run.id}/results/bulk-status`, { resultIds: other.map(row => row.id), status: 'PASSED' });
  const rerun = await call('POST', `/runs/${run.id}/rerun`);
  assert.equal(rerun.parentRunId, run.id);
  assert.equal(rerun.summary.total, 1);
  const recorded = await call('GET', `/runs/${run.id}/results?status=FAILED`);
  assert.ok(recorded.items[0].defect?.id);
  const defectId = recorded.items[0].defect.id;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const defect = await call('GET', `/defects/${defectId}`);
    if (defect.trackerWorkItemId && defect.trackerSyncState === 'SYNCED') {
      return { runId: run.id, resultId: first.id, defectId, trackerWorkItemId: defect.trackerWorkItemId };
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  assert.fail('Дефект QA не синхронизирован с Task Tracker');
}

async function verifyReports(page) {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
  const today = Date.now();
  const period = `from=${date.format(today - 7 * 86_400_000)}&to=${date.format(today)}`;
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/v1/reports/R-06/query')),
    login(page, `${reportsUrl}/ui/reports/R-06?${period}&projects=${projectId}`, 'lead'),
  ]);
  assert.ok(response.ok(), `План-факт: ${response.status()}`);
  const result = await response.json();
  assert.ok(Number(result.totals['M-01']) > 0, 'Нет трудозатрат демопроекта');
  assert.ok(Number(result.totals['M-02']) > 0, 'Нет плановых часов демопроекта');
  const [created] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url() === `${reportsUrl}/api/v1/exports`),
    page.getByRole('button', { name: 'Выгрузить CSV' }).click(),
  ]);
  assert.ok(created.ok(), `Постановка выгрузки: ${created.status()}`);
  const { exportId } = await created.json();
  await page.getByText('Выгрузка CSV поставлена в очередь.').waitFor();
  await page.getByRole('link', { name: 'Открыть выгрузки', exact: true }).click();
  const latest = page.getByRole('row').filter({ hasText: 'R-06' }).first();
  const download = latest.getByRole('button', { name: 'Скачать' });
  await download.waitFor({ timeout: 90_000 });
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  assert.equal(file.suggestedFilename(), `R-06-${exportId}.csv`);
  assert.ok((await stat(await file.path())).size > 0);
  return { actualHours: result.totals['M-01'], plannedHours: result.totals['M-02'], exportId };
}

assert.ok(password, 'DEMO_USER_PASSWORD должен соответствовать локальному Keycloak');
const browser = await chromium.launch({
  executablePath: process.env.DEMO_CHROMIUM || undefined,
  args: ['--no-proxy-server'],
});
try {
  const qa = await browser.newPage();
  qa.setDefaultTimeout(45_000);
  const qaFlow = await verifyQa(qa);
  await qa.close();
  console.log('QA: вход, вложение 2 МиБ, массовый результат, повторный прогон и задача в Task Tracker');
  const reports = await browser.newPage();
  reports.setDefaultTimeout(45_000);
  const reportFlow = await verifyReports(reports);
  console.log('Reports: вход, план-факт и скачивание CSV');
  if (process.env.DEMO_FLOW_OUTPUT) {
    await writeFile(process.env.DEMO_FLOW_OUTPUT, JSON.stringify({ qa: qaFlow, reports: reportFlow }, null, 2) + '\n');
  }
} finally {
  await browser.close();
}
