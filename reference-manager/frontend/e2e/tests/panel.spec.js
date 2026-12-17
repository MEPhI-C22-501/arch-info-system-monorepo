// scenarios of the admin panel on the demonstration data of `task up`: login, states of the screens, the form,
// roles, the slice at a moment, group operations, the narrow screen and the keyboard (document 115, P-01..P-14)
const { test, expect } = require('@playwright/test');

// display names of the local realm users in deployments/seed/profiles.sql, the header shows them from /v1/profiles/me
const DISPLAY_NAMES = { admin: 'Reference Admin', reader: 'Reference Reader', 'hr-admin': 'HR Admin', outsider: 'No Roles User' };

// users of the local realm, the password equals the login
async function login(page, user, path) {
  await page.goto(path || '/admin/');
  await page.getByLabel('Username or email').fill(user);
  await page.getByLabel('Password', { exact: true }).fill(user);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await expect(page.locator('#who')).toContainText(DISPLAY_NAMES[user] ? new RegExp(`${user}|${DISPLAY_NAMES[user]}`) : user);
}

// the Keycloak of the stand, E2E_BASE_URL of another stand comes with its own
const KEYCLOAK_URL = process.env.E2E_KEYCLOAK_URL || 'http://localhost:8183';

test('the root of the panel redirects to /admin/ on the same port', async ({ page, baseURL }) => {
  const response = await page.request.get('/', { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  expect(response.headers().location).toBe('/admin/');

  const bare = await page.request.get('/admin', { maxRedirects: 0 });
  expect(bare.headers().location).toBe('/admin/');

  await page.goto('/');
  await expect(page).toHaveURL(new RegExp(`^(${baseURL}/admin/|${KEYCLOAK_URL}/)`));
});

test('the files of the panel are revalidated, so a new version never runs with scripts of the old one', async ({ page }) => {
  for (const path of ['/admin/', '/admin/js/app.js', '/admin/js/catalogs.js', '/admin/app.css']) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()['cache-control'], path).toBe('no-cache');
    expect(response.headers()['content-security-policy'], `${path} keeps the security headers`).toContain("default-src 'self'");
  }
});

test('the catalog list shows the groups, the counts and an empty search result', async ({ page }) => {
  await login(page, 'hr-admin');
  await expect(page.locator('#view').getByRole('heading', { name: /Кадровые справочники/ })).toBeVisible();
  await expect(page.locator('#view').getByRole('heading', { name: /Оклады и отсутствия/ })).toBeVisible();
  await expect(page.locator('.catalog-card-count[aria-busy="false"]').first()).toBeVisible();

  await page.getByLabel('Поиск справочника').fill('нет такого');
  await expect(page.getByText('Ничего не найдено')).toBeVisible();
  await page.getByLabel('Поиск справочника').fill('Сотр');
  await expect(page.locator('#view').getByRole('link', { name: /Сотрудники/ })).toBeVisible();
});

test('a filtered list, a wrong filter at its field and an empty selection with a reset', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/employees');
  await page.getByLabel('Фильтр').fill('employment_state = "EMPLOYED"');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page).toHaveURL(/filter=employment_state/);
  const rows = page.locator('.table-wrap tbody tr');
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('caption')).toContainText('фильтр employment_state = "EMPLOYED"');
  // dates read as day, month and year
  await expect(rows.first().locator('time').first()).toHaveText(/^\d{2}\.\d{2}\.\d{4}$/);

  await page.getByLabel('Фильтр').fill('employment_state =');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByLabel('Фильтр')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#filterError')).not.toBeEmpty();

  await page.getByLabel('Фильтр').fill('family_name = "Нет такого"');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();
  await page.getByRole('link', { name: 'Сбросить отбор' }).click();
  await expect(rows.first()).toBeVisible();
});

test('the form shows the error of the service at its field and takes the focus there', async ({ page }) => {
  const code = `e2e-${Date.now()}`;
  await login(page, 'hr-admin', '/admin/positions/new');
  await expect(page.getByRole('heading', { name: /Новая запись: Должности/ })).toBeVisible();

  await page.getByLabel(/^Код/).fill('Wrong Code');
  await page.getByLabel(/^Наименование/).fill('Должность из теста');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  const codeInput = page.getByLabel(/^Код/);
  await expect(codeInput).toHaveAttribute('aria-invalid', 'true');
  await expect(codeInput).toBeFocused();
  await expect(page.locator('#f-code-error')).not.toBeEmpty();

  await codeInput.fill(code);
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Создана запись' })).toBeVisible();
  await expect(page.getByRole('heading', { name: new RegExp(code) })).toBeVisible();
});

test('the code of a grade is read only after creation, the employee card shows the grade of the assignment in effect', async ({ page }) => {
  // BR-RM-18: the code is set on creation and kept, so a consumer may keep it as a reference
  await login(page, 'admin', '/admin/grades/1');
  const code = page.getByLabel(/^Код/);
  await expect(code).toHaveJSProperty('readOnly', true);
  await expect(page.getByText('не меняется').first()).toBeVisible();

  // FR-RM-69: the grade is a dated value of the assignment, the card shows it next to the unit and the position
  const current = page.locator('.card', { has: page.getByRole('heading', { name: 'Действующие значения' }) });
  await page.goto('/admin/employees/1');
  await expect(current).toContainText('Грейд');
  await expect(current).toContainText('Lead');
  await page.goto('/admin/employees/6');
  await expect(current).toContainText('не указан');
});

test('a new assignment takes an optional grade', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/assignments/new');
  const grade = page.locator('.record-form').getByLabel(/^Грейд/);
  await expect(grade).toBeVisible();
  await expect(grade).not.toHaveAttribute('required', '');
});

test('a reader sees records read only, a user without roles gets the refusal screen', async ({ page, context }) => {
  await login(page, 'reader', '/admin/positions/1');
  await expect(page.getByRole('link', { name: 'Оклады', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Отсутствия', exact: true })).toHaveCount(0);
  await expect(page.getByRole('note')).toContainText('Только чтение');
  await expect(page.getByRole('button', { name: 'Сохранить' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Удалить' })).toHaveCount(0);

  await page.goto('/admin/salaries');
  await expect(page.getByRole('heading', { name: 'Нет доступа' })).toBeVisible();

  await context.clearCookies();
  await page.evaluate(() => sessionStorage.clear());
  await login(page, 'outsider');
  await expect(page.getByRole('heading', { name: 'Нет доступа' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Выйти и войти/ })).toBeVisible();
});

test('an account without roles of the service sees its own name and the refusal screen (ADR-024)', async ({ page }) => {
  await login(page, 'outsider');
  await expect(page.locator('#profile-display-name')).toHaveText('No Roles User');
  await expect(page.getByRole('heading', { name: 'Нет доступа' })).toBeVisible();
});

test('a hire with the login of a foreign Keycloak account opens the stored PENDING record and tells the way out', async ({ page }) => {
  const stamp = String(Date.now() % 1e9);
  await login(page, 'hr-admin', '/admin/employees/new');
  await page.getByLabel(/^Табельный номер/).fill(stamp);
  await page.getByLabel(/^Фамилия/).fill('Конфликтова');
  await page.getByLabel(/^Имя/).fill('Ольга');
  await page.getByLabel(/^Адрес почты/).fill(`conflict.${stamp}@example.org`);
  // the realm user outsider has the email outsider@reference-manager.local, so the login is taken
  await page.getByLabel(/^Логин/).fill('outsider');
  await page.getByLabel(/^Дата приёма/).fill('2026-11-24');
  await page.getByRole('button', { name: 'Сохранить' }).click();

  try {
    await expect(page).toHaveURL(/\/admin\/employees\/\d+$/);
    await expect(page.getByText(/Конфликт учётной записи: запись сотрудника сохранена в состоянии PENDING/)).toBeVisible();
    await expect(page.locator('#syncAccount')).toBeVisible();
  } finally {
    // the stored record keeps the login taken, so it is purged for the next run
    if (/\/admin\/employees\/\d+$/.test(page.url())) {
      await page.getByRole('button', { name: 'Удалить', exact: true }).click();
      await page.locator('#confirmYes').click();
      await page.getByRole('button', { name: 'Удалить окончательно' }).click();
      await page.locator('#confirmYes').click();
      await expect(page).toHaveURL(/\/admin\/employees$/);
    }
  }
});

test('a value with markup is shown as text and never runs (security check X-1)', async ({ page }) => {
  const code = `xss-${Date.now() % 1e9}`;
  const markup = '<img src=x onerror="window.__xss = 1">';
  await login(page, 'hr-admin', '/admin/positions/new');
  await page.getByLabel(/^Код/).fill(code);
  await page.getByLabel(/^Наименование/).fill(markup);
  await page.getByRole('button', { name: 'Сохранить' }).click();
  try {
    await expect(page.getByRole('heading', { name: new RegExp(code) })).toBeVisible();
    await expect(page.locator('main')).toContainText(markup);
    expect(await page.locator('main img').count()).toBe(0);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  } finally {
    if (/\/admin\/positions\/\d+$/.test(page.url())) {
      await page.getByRole('button', { name: 'Удалить', exact: true }).click();
      await page.locator('#confirmYes').click();
      await page.getByRole('button', { name: 'Удалить окончательно' }).click();
      await page.locator('#confirmYes').click();
      await expect(page).toHaveURL(/\/admin\/positions$/);
    }
  }
});

test('a return link to another site in the address is ignored (security check X-5)', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/positions/new?back=https://evil.example/admin/');
  await expect(page.getByRole('heading', { name: /Новая запись: Должности/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Назад' })).toHaveAttribute('href', '/admin/positions');
});

test('a slice at a moment before the demonstration data is empty and narrows the export', async ({ page }) => {
  await login(page, 'reader', '/admin/positions');
  await page.getByLabel('На момент').fill('2020-01-01T12:00');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page).toHaveURL(/readTime=2020-01-01T/);
  await expect(page.getByText(/Срез на 01\.01\.2020/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ничего не найдено' })).toBeVisible();

  await page.goto('/admin/positions?readTime=2099-01-01T00:00:00.000Z');
  await expect(page.locator('.table-wrap tbody tr').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Выгрузить отобранное в Excel' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Выгрузить отобранное в Excel' }).click();
  expect((await download).suggestedFilename()).toBe('positions.xlsx');
});

test('a group revision of salaries is planned first and saves nothing', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/org_units/1');
  await expect(page.getByRole('heading', { name: 'Групповые операции подразделения' })).toBeVisible();
  await expect(page.locator('.record-form').getByLabel(/^Вид/).locator('option:checked')).toHaveText('Подразделение');
  const form = page.locator('#reviseForm');
  await form.getByLabel('Включая вложенные подразделения').check();
  await form.getByLabel('Процент').fill('5');
  await form.getByRole('button', { name: 'Проверить' }).click();
  await expect(form.getByText(/^План: изменится окладов \d+, ничего не сохранено\./)).toBeVisible();
  await expect(form.locator('tbody tr').first()).toBeVisible();
  await expect(form.getByText('после выполнения').first()).toBeVisible();

  await form.getByLabel('Изменение').selectOption('amount');
  await form.getByLabel('Новая сумма').fill('-1');
  await form.getByRole('button', { name: 'Проверить' }).click();
  await expect(form.locator('[data-field="amount"] .error')).not.toBeEmpty();
});

test('a click anywhere on a row opens the record, the controls of the row keep their own clicks', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/employees');
  const row = page.locator('.table-wrap tbody tr').nth(1);
  const familyName = row.locator('td[data-label="Сотрудник"]');
  const name = (await familyName.textContent()).trim().split(' ')[0];
  await familyName.click();
  await expect(page).toHaveURL(/\/admin\/employees\/\d+$/);
  await expect(page.locator('#view').getByRole('heading', { level: 2 }).first()).toContainText(name);

  // a reference in the row leads to the referenced record, not to the row
  await page.goto('/admin/employees');
  await page.locator('.table-wrap tbody tr').first().locator('td[data-label="Подразделение"]').getByRole('link').click();
  await expect(page).toHaveURL(/\/admin\/org_units\/\d+$/);

  // a catalog card opens the catalog
  await page.goto('/admin/');
  await page.locator('.catalog-card', { hasText: '/v1/positions/' }).click();
  await expect(page).toHaveURL(/\/admin\/positions$/);
});

test('a table is part of the page: no inner scroll box, striped rows, a sticky header', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await login(page, 'hr-admin', '/admin/employees');
  await page.mouse.move(0, 0);
  const wrap = page.locator('.table-wrap');
  await expect(wrap.locator('tbody tr').first()).toBeVisible();
  const box = await wrap.evaluate((node) => {
    const style = getComputedStyle(node);
    return { maxHeight: style.maxHeight, overflowY: style.overflowY, inner: node.scrollHeight - node.clientHeight, wide: node.scrollWidth - node.clientWidth };
  });
  expect(box).toEqual({ maxHeight: 'none', overflowY: 'visible', inner: 0, wide: 0 });

  // short values never break inside: a date and a state badge take one line each
  const lines = await wrap.locator('tbody tr').first().evaluate((row) => ({
    date: row.querySelector('time').getClientRects().length,
    badge: row.querySelector('.badge').getClientRects().length,
  }));
  expect(lines).toEqual({ date: 1, badge: 1 });
  await expect(wrap.locator('thead th', { hasText: 'Удалена' })).toHaveCount(0);
  await expect(wrap.locator('tbody tr').first().locator('td[data-label="Сотрудник"]')).toHaveText('Иванов Иван');
  await expect(wrap.locator('thead th', { hasText: 'Логин' })).toHaveCount(0);

  // a reference cell names the record shortly and keeps the full label in the tooltip
  const unit = wrap.locator('tbody tr').first().locator('td[data-label="Подразделение"]').getByRole('link');
  await expect(unit).toHaveText(/^\S.* #\d+$/);
  await expect(unit).toHaveAttribute('title', /\S+ \S+/);

  const [odd, even] = await wrap.locator('tbody tr').evaluateAll((rows) => rows.slice(0, 2).map((row) => getComputedStyle(row).backgroundColor));
  expect(even).toBe('rgb(247, 245, 250)');
  expect(odd).not.toBe(even);

  const headerTop = await wrap.locator('thead th').first().evaluate((node) => getComputedStyle(node).top);
  expect(headerTop).toBe('0px');
});

test('on a narrow screen a table becomes cards with the column names', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'hr-admin', '/admin/employees');
  const firstRow = page.locator('.table-wrap tbody tr').first();
  await expect(firstRow).toBeVisible();
  expect(await firstRow.evaluate((row) => getComputedStyle(row).display)).toBe('block');
  const label = await firstRow.locator('td[data-label="Табельный номер"]').evaluate((cell) => getComputedStyle(cell, '::before').content);
  expect(label).toContain('Табельный номер');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Развернуть навигацию' }).click();
  await expect(page.getByRole('link', { name: 'Должности', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Свернуть навигацию' }).click();
  await expect(page.locator('#appNavigation')).toBeHidden();

  await page.goto('/admin/');
  const searchWidth = await page.getByLabel('Поиск справочника').evaluate((input) => input.getBoundingClientRect().width);
  expect(searchWidth).toBeGreaterThan(250);
});

test('the keyboard reaches the content first and the theme switches to dark', async ({ page }) => {
  await login(page, 'reader');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Перейти к содержимому' })).toBeFocused();

  await page.getByRole('button', { name: /^Тема:/ }).click();
  await page.getByRole('button', { name: /^Тема:/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(background).toBe('rgb(25, 24, 33)');
});


test('sidebar navigation follows the current catalog and keeps the collapsed preference', async ({ page }) => {
  await login(page, 'hr-admin');
  const toggle = page.getByRole('button', { name: 'Свернуть навигацию' });
  await toggle.click();
  await expect(page.locator('#appShell')).toHaveAttribute('data-sidebar', 'collapsed');
  await expect(page.getByRole('button', { name: 'Развернуть навигацию' })).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(page.locator('#appShell')).toHaveAttribute('data-sidebar', 'collapsed');

  await page.getByRole('link', { name: 'Должности', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/positions$/);
  await expect(page.getByRole('link', { name: 'Должности', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: 'Все справочники', exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
});

test('column sorting updates the URL and survives another selection', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/employees');
  await page.getByRole('link', { name: 'Сотрудник: не отсортировано. Изменить сортировку' }).click();
  await expect(page).toHaveURL(/order_by=family_name/);
  await expect(page.locator('th[aria-sort="ascending"]')).toContainText('Сотрудник');
  await page.getByRole('link', { name: 'Сотрудник: по возрастанию. Изменить сортировку' }).click();
  await expect(page).toHaveURL(/order_by=family_name\+desc/);
  await expect(page.locator('th[aria-sort="descending"]')).toContainText('Сотрудник');

  await page.getByLabel('Фильтр AIP-160').fill('employment_state = "EMPLOYED"');
  await page.getByRole('button', { name: 'Применить' }).click();
  await expect(page).toHaveURL(/filter=employment_state/);
  await expect(page).toHaveURL(/order_by=family_name\+desc/);
  await expect(page.locator('.active-filters')).toContainText('по убыванию');
});

test('history shows before and after values and restores the state on a revision', async ({ page }) => {
  await login(page, 'hr-admin', '/admin/employees/1');
  const latest = page.locator('.revision').first();
  await expect(latest).toBeVisible();
  await expect(latest.locator('.history-before').first()).toContainText('Было');
  await expect(latest.locator('.history-after').first()).toContainText('Стало');
  await expect(latest.locator('.history-before del').first()).not.toBeEmpty();
  await expect(latest.locator('.history-after ins').first()).not.toBeEmpty();
  await latest.getByRole('button', { name: 'Показать состояние на ревизию' }).click();
  await expect(page.locator('.history-card > div').last()).toContainText(/Состояние на ревизию \d+/);
});
