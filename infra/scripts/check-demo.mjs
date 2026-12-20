import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(`${process.env.DEMO_PLAYWRIGHT_ROOT}/package.json`);
const { chromium } = require('playwright');
const password = process.env.DEMO_USER_PASSWORD;
const qaUrl = process.env.DEMO_QA_URL ?? 'http://localhost:8091';
const reportsUrl = process.env.DEMO_REPORTS_URL ?? 'http://localhost:8095';
const trackerUrl = process.env.DEMO_TRACKER_URL ?? 'http://localhost:3000';
const referenceUrl = process.env.DEMO_REFERENCE_URL ?? 'http://localhost:8084';
const planningUrl = process.env.DEMO_PLANNING_URL ?? 'http://localhost:8085';
const projectId = 'dddddddd-0000-0000-0000-000000000001';
const taskId = 'dddddddd-0000-0000-0000-000000000003';
const iterationId = 'dddddddd-0000-0000-0000-000000000010';
const planningProjectId = '10000000-0000-4000-8000-000000000002';
const releaseId = '1370b284-f899-5125-92f6-5941c176a164';
const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });

async function verifyHttpBoundaries(page) {
  const modules = [
    ['Task Tracker', trackerUrl, '/', '/api/v1/me', '/api/v1/work-items'],
    ['Planning', planningUrl, '/', '/api/v1/projects', '/api/v1/projects'],
    ['QA', qaUrl, '/', '/api/v1/test-cases', '/api/v1/test-cases'],
    ['Reference Manager', referenceUrl, '/admin/', '/v1/positions/', '/v1/positions/'],
    ['Reports', reportsUrl, '/ui/', '/api/v1/reports', '/api/v1/exports'],
  ];
  const results = {};
  for (const [module, origin, home, readPath, writePath] of modules) {
    const shell = await page.request.get(origin + home);
    assert.equal(shell.status(), 200, `${module}: интерфейс`);
    const headers = shell.headers();
    assert.match(headers['content-security-policy'] ?? '', /script-src 'self'/, module);
    assert.match(headers['content-security-policy'] ?? '', /frame-ancestors 'none'/, module);
    assert.equal(headers['x-content-type-options'], 'nosniff', module);
    assert.equal(headers['referrer-policy'], 'no-referrer', module);

    const read = await page.request.get(origin + readPath);
    assert.equal(read.status(), 401, `${module}: чтение без токена`);
    const write = await page.request.post(origin + writePath, { data: {}, headers: { Cookie: 'demo_check=present' } });
    assert.equal(write.status(), 401, `${module}: запись без токена`);
    const preflight = await page.request.fetch(origin + writePath, {
      method: 'OPTIONS',
      headers: { Origin: 'https://check.example.invalid', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(preflight.headers()['access-control-allow-origin'], undefined, `${module}: CORS`);
    results[module] = { anonymousRead: read.status(), anonymousWrite: write.status(), corsAllowed: false, browserHeaders: true };
  }
  return results;
}

async function login(page, url, user, automatic = false) {
  await page.goto(url);
  if (!automatic) await page.getByRole('button', { name: 'Войти через Keycloak' }).click();
  await page.locator('#username').fill(user);
  await page.locator('#password').fill(password);
  await page.locator('#kc-login').click();
}

async function authenticatedApi(page, url, path, user, automatic = false) {
  const base = new URL(url).origin;
  const [request] = await Promise.all([
    page.waitForRequest(request => request.method() === 'GET' && request.url().split('?')[0] === base + path),
    login(page, url, user, automatic),
  ]);
  const authorization = await request.headerValue('authorization');
  assert.ok(authorization, `Токен после входа в ${url}`);
  return apiClient(page, base, authorization);
}

function apiClient(page, base, authorization) {
  return async (method, path, data, expected, headers = {}) => {
    const response = await page.request.fetch(base + path, { method, data, headers: { authorization, ...headers } });
    if (expected ? response.status() !== expected : !response.ok()) {
      assert.fail(`${method} ${path}: ${response.status()} ${(await response.text()).slice(0, 500)}`);
    }
    if (response.status() !== 204) return response.json();
  };
}

async function eventually(check, message) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  assert.fail(message);
}

async function verifyAttachment(page, name, size, stepId = null) {
  const [uploaded] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url() === `${qaUrl}/api/v1/attachments`),
    page.getByLabel('Добавить файл').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.alloc(size, 'a') }),
  ]);
  assert.equal(uploaded.status(), 201);
  assert.equal((await uploaded.json()).stepId, stepId);
  const link = page.getByRole('button', { name, exact: true });
  const [file] = await Promise.all([page.waitForEvent('download'), link.click()]);
  assert.equal(file.suggestedFilename(), name);
  assert.equal((await stat(await file.path())).size, size);
  await page.getByRole('button', { name: `Удалить ${name}`, exact: true }).click();
  await link.waitFor({ state: 'hidden' });
}

async function verifyCaseExchange(page) {
  for (const [label, mime] of [
    ['CSV', 'text/csv'], ['Excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ]) {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: `Выгрузить ${label}`, exact: true }).click(),
    ]);
    const name = file.suggestedFilename();
    await page.getByLabel('Файл для импорта').setInputFiles({ name, mimeType: mime, buffer: await readFile(await file.path()) });
    const [preview] = await Promise.all([
      page.waitForResponse(response => response.url().startsWith(`${qaUrl}/api/v1/test-cases/import?`)),
      page.getByRole('button', { name: `Проверить ${name}`, exact: true }).click(),
    ]);
    assert.ok(preview.ok(), `Проверка импорта ${label}: ${preview.status()}`);
    const result = await preview.json();
    assert.ok(result.created > 0);
    assert.equal(result.rejected, 0);
    assert.equal(result.applied, false);
  }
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
  const call = apiClient(page, qaUrl + '/api/v1', authorization);
  await verifyCaseExchange(page);
  const { accountUserId } = await call('GET', '/profile');
  const plan = await call('POST', '/test-plans', {
    name: 'Проверка релиза и итерации', scopeKind: 'ITERATION', owner: accountUserId,
    startDate: date.format(), endDate: date.format(), planningProjectId, planningReleaseId: releaseId,
    trackerIterationId: iterationId,
  }, 201);
  assert.ok(plan.refsVerified && plan.planningPlanVersionId);
  assert.equal(plan.trackerIterationId, iterationId);
  const cases = await call('GET', '/test-cases?pageSize=1');
  await page.goto(`${qaUrl}/test-cases/${cases.items[0].id}`);
  await verifyAttachment(page, 'demo-attachment.log', 2 * 1024 * 1024);
  const suites = await call('GET', '/suites?purpose=ACCEPTANCE');
  const acceptance = await call('GET', `/suites/${suites.items[0].id}`);
  await call('POST', `/test-plans/${plan.id}/cases`, { ids: acceptance.caseIds });
  await call('POST', `/test-plans/${plan.id}/activate`);
  const run = await call('POST', '/runs', { planId: plan.id, environment: 'dev', start: true });
  const results = await call('GET', `/runs/${run.id}/results?pageSize=100`);
  assert.ok(results.items.length >= 25, 'Ожидается приёмочный набор минимум из 25 кейсов');
  const [first, ...other] = results.items;
  await page.goto(`${qaUrl}/runs/${run.id}/results/${first.id}`);
  await page.getByLabel('Куда приложить').selectOption(first.steps[0].stepId);
  await verifyAttachment(page, 'step-attachment.log', 1024, first.steps[0].stepId);
  const failed = await call('POST', `/runs/${run.id}/results/bulk-status`, {
    resultIds: [first.id], status: 'FAILED', comment: 'Демонстрационная проверка',
  });
  assert.equal(failed.changed, 1);
  await call('POST', `/runs/${run.id}/results/bulk-status`, { resultIds: other.map(row => row.id), status: 'PASSED' });
  const rerun = await call('POST', `/runs/${run.id}/rerun`);
  assert.equal(rerun.parentRunId, run.id);
  assert.equal(rerun.summary.total, 1);
  await call('POST', `/runs/${rerun.id}/abort`);
  await call('POST', `/test-plans/${plan.id}/complete`);
  const recorded = await call('GET', `/runs/${run.id}/results?status=FAILED`);
  assert.ok(recorded.items[0].defect?.id);
  const defectId = recorded.items[0].defect.id;
  const flow = await eventually(async () => {
    const defect = await call('GET', `/defects/${defectId}`);
    if (defect.trackerWorkItemId && defect.trackerSyncState === 'SYNCED') {
      return {
        runId: run.id, resultId: first.id, defectId, trackerWorkItemId: defect.trackerWorkItemId,
        planVersionId: plan.planningPlanVersionId, iterationId,
      };
    }
    return null;
  }, 'Дефект QA не синхронизирован с Task Tracker');
  return { flow, qa: call };
}

async function verifyPlanning(browser, tracker) {
  const leadPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const adminPage = await browser.newPage();
  const lead = await authenticatedApi(leadPage, planningUrl, '/api/v1/me', 'lead', true);
  const admin = await authenticatedApi(adminPage, planningUrl, '/api/v1/me', 'admin', true);
  const office = await lead('GET', '/api/v1/me');
  const owner = await admin('GET', '/api/v1/me');
  const [portfolioId] = office.portfolios;
  const employeeId = 'employees/4'; // Numeric RM key of the demo member, personnel number 1004.
  const post = (api, method, path, body, status, revision, key = randomUUID()) =>
    api(method, '/api/v1/' + path, body, status, { 'Idempotency-Key': key, ...(revision ? { 'If-Match': `"${revision}"` } : {}) });
  const { specialties, grades } = await eventually(async () => {
    const options = await lead('GET', '/api/v1/planning-options?portfolioId=' + portfolioId);
    return options.specialties.length && options.grades.length ? options : null;
  }, 'Справочник Planning недоступен');
  const project = await post(lead, 'POST', 'projects', { portfolioId, programId: null, code: 'DEMO-' + randomUUID().slice(0, 8),
    name: 'Планирование нового проекта', goal: 'Сквозная проверка общего Compose', managerSubject: office.subject }, 201);
  const created = await post(lead, 'POST', `projects/${project.id}/versions`, { baseVersionId: null, kind: 'PLAN', name: 'Первая версия' }, 201);
  const versionPath = `versions/${created.id}`;
  // Keep the manual create/update test outside Planning's rolling 30-day HR calendar.
  const calendar = await admin('GET', '/api/v1/availability');
  const occupied = new Set(calendar.filter(row => row.data.employeeId === employeeId).map(row => row.data.date));
  const monday = new Date(date.format() + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() + 35);
  monday.setUTCDate(monday.getUTCDate() + (8 - monday.getUTCDay()) % 7);
  while (occupied.has(monday.toISOString().slice(0, 10))) monday.setUTCDate(monday.getUTCDate() + 7);
  const day = monday.toISOString().slice(0, 10);
  const next = new Date(monday.getTime() + 86400000).toISOString().slice(0, 10);
  const item = (type, name, parentItemId, start, finish, plannedHours) => ({
    id: randomUUID(), logicalItemId: randomUUID(), parentItemId, type, name, start, finish, plannedHours,
  });
  const release = item('RELEASE', 'Релиз нового проекта', null, day, next, 6);
  const epic = item('EPIC', 'Подготовка', release.id, day, day, 6);
  const feature = item('FEATURE', `Новая задача ${project.code}`, epic.id, day, day, 6);
  const milestone = item('MILESTONE', 'Приёмка', release.id, next, next, 0);
  const demand = { id: randomUUID(), planItemId: feature.id, roleCode: specialties[0].id,
    gradeCode: grades[0].id, periodStart: day, periodEnd: day, hours: 6 };
  const body = { name: created.name, planningMode: created.planningMode, horizonStart: day, horizonEnd: next,
    items: [release, epic, feature, milestone], dependencies: [{ id: randomUUID(), type: 'FS',
      predecessorId: feature.id, successorId: milestone.id, lagWorkingDays: 0 }], demands: [demand], allocations: [] };
  let version = await post(lead, 'PUT', `${versionPath}/draft`, body, 200, created.revision);
  const capacity = await post(admin, 'POST', 'availability', { portfolioId, employeeId, date: day,
    calendarCode: 'compose-demo', timeZone: 'Europe/Moscow', nominalHours: 8, absenceHours: 4, availableHours: 4,
    status: 'CONFIRMED' }, 201);
  const allocation = await post(lead, 'POST', `${versionPath}/assignments`, { demandId: demand.id, employeeId, date: day, hours: 6 }, 201, version.revision);
  await post(admin, 'POST', `${versionPath}/confirm-resources`, {}, 422, allocation.revision);
  await post(admin, 'PUT', 'availability/' + capacity.data.id,
    { ...capacity.data, absenceHours: 2, availableHours: 6 }, 200, capacity.revision);
  version = await lead('GET', '/api/v1/' + versionPath);
  version = await post(admin, 'POST', `${versionPath}/confirm-resources`, {}, 200, version.revision);
  version = await post(lead, 'PUT', `${versionPath}/money-baseline`, { baselineBudget: 5000, currencyCode: 'RUB' }, 200, version.revision);
  version = await post(lead, 'POST', `${versionPath}/submit`, { reviewers: [{ subject: owner.subject, role: 'FINAL_APPROVER', resourceScope: [] }] }, 200, version.revision);
  version = await post(admin, 'POST', `${versionPath}/decisions`, { reviewRound: version.reviewRound,
    contentRevision: version.contentRevision, decision: 'APPROVE', comment: null }, 200, version.revision);
  await post(admin, 'POST', `${versionPath}/activate`, { projectRevision: project.revision }, 200, version.revision);
  const active = await lead('GET', '/api/v1/' + versionPath);
  assert.equal(active.status, 'ACTIVE');
  await post(lead, 'PATCH', `${versionPath}/timeline`, { itemId: feature.id, start: day, finish: day }, 409, active.revision);
  await eventually(async () => (await lead('GET', '/api/v1/workspace?projectId=' + project.id)).publication === 'SUCCEEDED',
    'Task Tracker не подтвердил публикацию нового проекта');
  const projected = await tracker('GET', '/api/v1/work-items?type=TASK&search=' + encodeURIComponent(feature.name));
  assert.equal(projected.items.length, 1);
  const [task] = projected.items;
  await tracker('POST', `/api/v1/work-items/${task.id}/time-logs`, { loggedDate: date.format(), hours: 2,
    comment: 'Факт для проверки прогноза нового проекта' }, 201);
  await post(lead, 'PUT', `${versionPath}/forecast-inputs`, { etc: 6, rate: 1000, currencyCode: 'RUB' }, 200);
  const forecast = await eventually(async () => {
    const operation = await post(lead, 'POST', `${versionPath}/forecasts`, { contentRevision: active.contentRevision }, 202);
    const result = await lead('GET', '/api/v1/forecasts/' + operation.resultId);
    return result.quality === 'COMPLETE' && result.actualHours === 2 ? result : null;
  }, 'В прогноз нового проекта не поступил факт Task Tracker');
  assert.equal(forecast.estimatedTotalCost, 8000);
  assert.equal(forecast.budgetAdjustment, 3000);
  assert.equal(forecast.forecastFinish, next);
  const sync = await lead('GET', `/api/v1/projects/${project.id}/synchronization`);
  assert.equal(sync.tasks.length, 1);
  const [binding] = sync.tasks;
  assert.equal(binding.logicalItemId, feature.logicalItemId);
  assert.equal(binding.employeeId, employeeId);
  assert.equal(binding.taskId, task.id);
  assert.equal(binding.actualHours, 2);
  assert.ok(binding.externalId);
  if (process.env.DEMO_SCREENSHOTS) {
    await mkdir(process.env.DEMO_SCREENSHOTS, { recursive: true });
    await leadPage.locator('#nav a[href="#portfolio"]').click();
    await leadPage.locator(`[data-project="${project.id}"][data-project-screen="portfolio"]`).click();
    await leadPage.locator(`[data-project="${project.id}"][data-project-screen="gantt"]`).click();
    await leadPage.waitForFunction(id => !pending && state.projectId === id, project.id);
    await leadPage.getByRole('heading', { name: 'Бюджет часов', exact: true }).waitFor();
    const gantt = leadPage.locator('.card').filter({ has: leadPage.getByRole('heading', { name: `Сроки работ · ${project.name}` }) });
    await gantt.locator('.gantt-bar').first().waitFor();
    await gantt.scrollIntoViewIfNeeded();
    await leadPage.screenshot({path:join(process.env.DEMO_SCREENSHOTS, 'planning-new-project-gantt.png')});
    await leadPage.evaluate(() => { location.hash = 'forecast'; });
    await leadPage.locator('#section-tools a[href="#forecast"][aria-current="page"]').waitFor();
    await leadPage.locator('#forecast-finish').filter({ hasText: next }).waitFor();
    await leadPage.locator('#content').scrollIntoViewIfNeeded();
    await leadPage.screenshot({path:join(process.env.DEMO_SCREENSHOTS, 'planning-new-project-forecast.png')});
  }
  const scenarioKey = randomUUID();
  const scenarioBody = { baseVersionId: active.id, kind: 'SCENARIO', name: 'Что если' };
  const scenario = await post(lead, 'POST', `projects/${project.id}/versions`, scenarioBody, 201, null, scenarioKey);
  assert.deepEqual(await post(lead, 'POST', `projects/${project.id}/versions`, scenarioBody, 201, null, scenarioKey), scenario);
  // getVersion adds the latest tracker snapshot to the immutable plan.
  const { execution: _, ...originalPlan } = active;
  const { execution, ...currentPlan } = await lead('GET', '/api/v1/' + versionPath);
  assert.deepEqual(currentPlan, originalPlan);
  const executedTask = execution?.find(item => item.workItemId === task.id);
  assert.ok(executedTask, 'В снимке исполнения нет задачи из Task Tracker');
  assert.equal(executedTask.logicalItemId, binding.logicalItemId);
  assert.equal(executedTask.actualHours, binding.actualHours);
  const state = await lead('GET', '/api/v1/projects/' + project.id);
  await post(admin, 'POST', `projects/${project.id}/archive`, { reason: 'Приёмочная проверка' }, 200, state.revision);
  await leadPage.close();
  await adminPage.close();
  return { projectId: project.id, planVersionId: active.id, logicalItemId: feature.logicalItemId, scenarioId: scenario.id,
    taskExternalId: binding.externalId,
    forecast: { actualHours: forecast.actualHours, forecastFinish: forecast.forecastFinish, budgetAdjustment: forecast.budgetAdjustment } };
}

async function verifyTrackerLink(page, qa, flow) {
  const tracker = await authenticatedApi(page, trackerUrl, '/api/v1/me', 'lead', true);
  const task = `/api/v1/work-items/${flow.trackerWorkItemId}`;
  const defect = `/defects/${flow.defectId}`;
  const comment = `Проверка комментария ${randomUUID()}`;
  await qa('POST', defect + '/comments', { body: comment });
  const work = await tracker('GET', task);
  const status = (await tracker('GET', '/api/v1/statuses')).find(row => row.name === 'В работе');
  assert.ok(status, 'В Task Tracker нет статуса «В работе»');
  await tracker('PATCH', task, { version: work.version, statusId: status.id });
  await eventually(async () => {
    const current = await qa('GET', defect);
    const comments = await tracker('GET', task + '/comments');
    return current.status === 'IN_PROGRESS' && comments.some(row => row.source === 'QA' && row.body === comment);
  }, 'Статус из Task Tracker или комментарий из QA не доставлен');
  return tracker;
}

async function verifyTrackerAttachment(page, workItemId) {
  const name = `demo-${randomUUID()}.txt`;
  const content = Buffer.from('Task Tracker demo attachment');
  const endpoint = `${trackerUrl}/api/v1/work-items/${workItemId}/attachments`;
  await page.goto(`${trackerUrl}/work-items/${workItemId}`);
  await page.getByRole('tab', { name: 'Вложения', exact: true }).click();
  const [upload] = await Promise.all([
    page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'POST'),
    page.getByLabel('Прикрепить файл', { exact: false }).setInputFiles({ name, mimeType: 'text/plain', buffer: content }),
  ]);
  assert.equal(upload.status(), 201);
  const { id } = await upload.json();
  const file = page.locator('.file-row').filter({ hasText: name });
  const [preview] = await Promise.all([
    page.waitForResponse(`${endpoint}/${id}`),
    file.getByRole('button', { name: 'Просмотр' }).click(),
  ]);
  assert.equal(preview.status(), 200);
  assert.equal(preview.headers()['content-type'], 'application/octet-stream');
  assert.match(preview.headers()['cache-control'] ?? '', /no-store/);
  assert.match(preview.headers()['content-disposition'] ?? '', /^attachment;/);
  await page.frameLocator(`iframe[title="${name}"]`).getByText(content.toString(), { exact: true }).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), file.getByRole('button', { name: 'Скачать' }).click()]);
  assert.equal(download.suggestedFilename(), name);
  assert.deepEqual(await readFile(await download.path()), content);
}

async function verifyReference(hr, viewer, tracker) {
  const suffix = randomUUID().slice(0, 8);
  const unitName = `Demo department ${suffix}`;
  const employee = {
    personnel_number: String(Number.parseInt(suffix, 16)), family_name: 'Demo', given_name: 'Integration',
    email: `demo-${suffix}@example.invalid`, username: `demo-${suffix}`, hire_date: date.format(),
  };
  await viewer('POST', '/v1/employees/', employee, 403);
  await viewer('GET', '/v1/salaries/?pageSize=1', undefined, 403);
  const unit = await hr('POST', '/v1/org_units/', { code: `demo-${suffix}`, name: unitName, kind: 'DEPARTMENT' }, 201);
  const hired = await hr('POST', '/v1/employees/', employee, 201);
  const subject = hired.account_user_id;
  assert.ok(subject && hired.account_state === 'ENABLED');
  const same = await hr('POST', `/v1/employees/${hired.id}/syncAccount`);
  assert.equal(same.account_user_id, subject);
  const sync = () => tracker('POST', '/api/v1/admin/directory/sync');
  const cachedUser = async () => (await tracker('GET', '/api/v1/users')).find(row => row.id === subject);
  const cachedUnit = async () => (await tracker('GET', '/api/v1/admin/directory')).departments.find(row => row.id === String(unit.id));
  await sync();
  assert.equal((await cachedUser())?.active, true);
  assert.equal((await cachedUnit())?.name, unitName);

  const renamed = `${unitName} renamed`;
  await hr('PATCH', `/v1/org_units/${unit.id}?updateMask=name`, { name: renamed });
  await hr('PATCH', `/v1/employees/${hired.id}?updateMask=family_name`, { family_name: 'Renamed' });
  await sync();
  assert.match((await cachedUser())?.name, /Renamed/);
  assert.equal((await cachedUnit())?.name, renamed);

  const dismissed = await hr('POST', `/v1/employees/${hired.id}/dismiss`, { dismissal_date: date.format() });
  assert.equal(dismissed.account_state, 'DISABLED');
  const deleted = await hr('DELETE', `/v1/org_units/${unit.id}`);
  assert.equal(deleted.is_deleted, true);
  await sync();
  assert.equal((await cachedUser())?.active, false);
  assert.equal((await cachedUnit())?.active, false);
  return { employeeId: hired.id, accountId: subject, deletedUnitId: unit.id, deletedUnitRevision: deleted.revision };
}

async function verifyReports(page, tracker) {
  const today = Date.now();
  const period = `from=${date.format(today - 7 * 86_400_000)}&to=${date.format(today)}`;
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/v1/reports/R-06/query')),
    login(page, `${reportsUrl}/ui/reports/R-06?${period}&projects=${projectId}`, 'lead'),
  ]);
  assert.ok(response.ok(), `План-факт: ${response.status()}`);
  const initial = await response.json();
  const query = response.request().postDataJSON();
  const reports = apiClient(page, reportsUrl, await response.request().headerValue('authorization'));
  const addedHours = 1.25;
  const time = await tracker('POST', `/api/v1/work-items/${taskId}/time-logs`, {
    loggedDate: date.format(today), hours: addedHours, comment: 'Сквозная проверка план-факта',
  }, 201);
  const updatedTask = await tracker('GET', `/api/v1/work-items/${taskId}`);
  const expectedHours = Number(initial.totals['M-01']) + addedHours;
  const result = await eventually(async () => {
    const report = await reports('POST', '/api/v1/reports/R-06/query', query);
    return Number(report.totals['M-01']) === expectedHours ? report : null;
  }, 'Новая трудозатрата из Task Tracker не дошла до Reports');
  assert.ok(Number(result.totals['M-01']) > 0, 'Нет трудозатрат демопроекта');
  assert.ok(Number(result.totals['M-02']) > 0, 'Нет плановых часов демопроекта');
  await page.getByRole('combobox', { name: /Разрез/ }).selectOption('epic');
  const [sliced] = await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/v1/reports/R-06/query')),
    page.getByRole('button', { name: 'Сформировать', exact: true }).click(),
  ]);
  assert.ok(sliced.ok(), `Разрез план-факта: ${sliced.status()}`);
  assert.equal(sliced.request().postDataJSON().slice[0], 'epic');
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
  const bytes = await readFile(await file.path());
  assert.ok(bytes.length > 0);
  return {
    actualHours: result.totals['M-01'], plannedHours: result.totals['M-02'], timeLogId: time.id,
    exportId, exportSha256: createHash('sha256').update(bytes).digest('hex'),
    trackerTask: { id: taskId, actualHours: updatedTask.actualHours, revision: updatedTask.version },
  };
}

async function verifyMemberBoundaries(browser, trackerWorkItemId, exportId) {
  const plan = {
    name: 'Проверка роли QA', scopeKind: 'PROJECT', owner: 'member',
    startDate: date.format(), endDate: date.format(), planningProjectId,
  };
  const checks = [
    ['Task Tracker', trackerUrl, '/api/v1/me', true, `/api/v1/work-items/${trackerWorkItemId}`, 'GET', 403],
    ['Planning', planningUrl, '/api/v1/me', true, '/api/v1/projects', 'GET', 403],
    ['QA', `${qaUrl}/test-cases`, '/api/v1/test-cases', false, '/api/v1/test-plans', 'POST', 403, plan],
    ['Reports', `${reportsUrl}/ui/`, '/api/v1/reports', false, `/api/v1/exports/${exportId}/file`, 'GET', 404],
  ];
  const result = {};
  for (const [module, url, read, automatic, path, method, status, data] of checks) {
    const page = await browser.newPage();
    const api = await authenticatedApi(page, url, read, 'member', automatic);
    await api('GET', read, undefined, 200);
    await api(method, path, data, status);
    result[module] = { method, path, status };
    await page.close();
  }
  return result;
}

assert.ok(password, 'DEMO_USER_PASSWORD должен соответствовать локальному Keycloak');
const browser = await chromium.launch({
  executablePath: process.env.DEMO_CHROMIUM || undefined,
  args: ['--no-proxy-server'],
});
try {
  const boundaryPage = await browser.newPage();
  const httpSecurity = await verifyHttpBoundaries(boundaryPage);
  await boundaryPage.close();
  const qa = await browser.newPage();
  qa.setDefaultTimeout(45_000);
  const { flow: qaFlow, qa: qaApi } = await verifyQa(qa);
  const trackerPage = await browser.newPage();
  const tracker = await verifyTrackerLink(trackerPage, qaApi, qaFlow);
  await verifyTrackerAttachment(trackerPage, qaFlow.trackerWorkItemId);
  await qa.close();
  console.log('QA и Task Tracker: вложение, массовый результат, повторный прогон, дефект, статус и комментарий');
  const planning = await verifyPlanning(browser, tracker);
  console.log('Planning: новый проект, ресурсы, согласование, факт, прогноз и архивирование');
  const reports = await browser.newPage();
  reports.setDefaultTimeout(45_000);
  const reportFlow = await verifyReports(reports, tracker);
  await reports.close();
  await trackerPage.close();
  console.log('Reports: вход, план-факт и скачивание CSV');
  const hr = await authenticatedApi(await browser.newPage(), `${referenceUrl}/admin/employees`, '/v1/employees/', 'admin', true);
  const viewer = await authenticatedApi(await browser.newPage(), `${referenceUrl}/admin/employees`, '/v1/employees/', 'member', true);
  const trackerAdmin = await authenticatedApi(await browser.newPage(), trackerUrl, '/api/v1/me', 'admin', true);
  const staff = await verifyReference(hr, viewer, trackerAdmin);
  console.log('Reference Manager и Task Tracker: приём, переименование, увольнение и удаление подразделения');
  const roleSecurity = await verifyMemberBoundaries(browser, qaFlow.trackerWorkItemId, reportFlow.exportId);
  console.log('Проверки безопасности: заголовки, вход, CORS и ограничения пользовательских ролей');
  if (process.env.DEMO_FLOW_OUTPUT) {
    const security = {
      http: httpSecurity,
      roles: { ...roleSecurity, 'Reference Manager': { hire: 403, salaries: 403 } },
      trackerAttachment: { preview: true, download: true, cacheControl: 'no-store' },
    };
    await writeFile(process.env.DEMO_FLOW_OUTPUT, JSON.stringify({ planning, qa: qaFlow, reports: reportFlow, staff, security }, null, 2) + '\n');
  }
} finally {
  await browser.close();
}
