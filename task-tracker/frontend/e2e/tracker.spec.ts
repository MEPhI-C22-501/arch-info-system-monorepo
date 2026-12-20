import { test, expect } from '@playwright/test';
import { demo } from './demo';

test('attachment storage failure leaves the card usable and allows retry', async ({ page }, testInfo) => {
  const id = 'dddddddd-0000-0000-0000-000000000003';
  await page.route(`**/api/v1/work-items/${id}/attachments`, route => route.fulfill({
    json: [{ id: 'test-file', fileName: 'evidence.txt', contentType: 'text/plain', sizeBytes: 8 }],
  }));
  let available = false;
  await page.route(`**/api/v1/work-items/${id}/attachments/test-file`, route => available
    ? route.fulfill({ contentType: 'text/plain', body: 'Evidence' })
    : route.fulfill({ status: 503, json: { errors: [{ field: 'file', reason: 'storage_unavailable' }] } }));
  await page.goto(`/work-items/${id}`);
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  const card = page.getByRole('dialog', { name: 'Карточка рабочего элемента' });
  await card.getByRole('tab', { name: 'Вложения' }).click();
  await card.getByRole('button', { name: 'Просмотр' }).click();
  await expect(card.getByRole('alert')).toHaveText(/Хранилище вложений временно недоступно/);
  await expect(card.getByRole('heading', { name: demo.task })).toBeVisible();
  await expect(card.locator('iframe')).toHaveCount(0);
  await card.screenshot({ path: testInfo.outputPath('attachment-unavailable.png') });

  available = true;
  await card.getByRole('button', { name: 'Просмотр' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.locator('iframe[title="evidence.txt"]')).toBeVisible();
});

test('iteration status distribution separates labels, counts and shares without overflow', async ({ page }, testInfo) => {
  let empty = false;
  await page.route(/\/api\/v1\/iterations\/[^/?]+$/, async route => {
    const response = await route.fetch();
    const iteration = await response.json();
    await route.fulfill({ response, json: { ...iteration, statusCounts: empty ? {} : {
      'Бэклог': 1, 'В работе': 2, 'Завершена': 3,
      'Очень длинное название пользовательского статуса для проверки переноса': 1,
    } } });
  });
  await page.goto('/iterations');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  const panel = page.locator('.iteration-statuses');
  await expect(panel.getByText('Всего: 7')).toBeVisible();
  const rows = panel.getByRole('listitem');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(2).locator('strong')).toHaveText('3');
  await expect(rows.nth(2).locator('small')).toHaveText('43%');
  await expect(rows.nth(2)).toHaveClass(/completed/);
  const fits = await rows.evaluateAll(elements => elements.every(row => {
    const label = row.querySelector('.status-summary-label > span:first-child')!.getBoundingClientRect();
    const value = row.querySelector('.status-summary-value')!.getBoundingClientRect();
    return label.right <= value.left && row.scrollWidth <= row.clientWidth;
  }));
  expect(fits).toBe(true);
  await panel.screenshot({ path: testInfo.outputPath('iteration-statuses.png') });
  empty = true;
  await page.reload();
  await expect(panel.getByText('В итерации пока нет элементов')).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(0);
});

test('saved backlog view restores filters and sort on the first page', async ({ page }) => {
  await page.goto('/backlog');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();

  const type = page.getByRole('combobox', { name: 'Тип', exact: true });
  const sort = page.getByRole('combobox', { name: 'Сортировка' });
  const view = page.getByRole('combobox', { name: 'Представление' });
  await page.getByRole('button', { name: 'Фильтры' }).click();
  await type.selectOption('TASK');
  await sort.selectOption('priority');
  await page.getByRole('button', { name: 'Представления' }).click();
  await page.getByRole('textbox', { name: 'Название представления' }).fill('Задачи по приоритету');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(view).toHaveValue('Задачи по приоритету');

  await page.goto('/backlog?type=BUG&sort=dueDate&page=3');
  await page.getByRole('button', { name: /Фильтры/ }).click();
  await page.getByRole('button', { name: 'Представления' }).click();
  await expect(type).toHaveValue('BUG');
  await Promise.all([
    page.waitForResponse(response => {
      const { pathname, searchParams } = new URL(response.url());
      return pathname === '/api/v1/work-items' && response.ok() && searchParams.get('type') === 'TASK'
        && searchParams.get('sort') === 'priority' && searchParams.getAll('page').join(',') === '1';
    }),
    view.selectOption('Задачи по приоритету'),
  ]);
  await expect(type).toHaveValue('TASK');
  await expect(sort).toHaveValue('priority');
  await expect(view).toHaveValue('Задачи по приоритету');
  await expect(page.getByText(/^Страница 1 из /)).toBeVisible();
});

test('OIDC login preserves a board deep link and browser navigation',async ({page},testInfo)=>{
  await page.goto('/board');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  await expect(page.getByRole('heading',{name:'Канбан-доска',exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath('board.png'),fullPage:true});
  await page.reload();
  await expect(page.getByRole('heading',{name:'Канбан-доска',exact:true})).toBeVisible();
  await page.getByRole('navigation').getByRole('button',{name:'Бэклог'}).click();
  await expect(page).toHaveURL(/\/backlog$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/board$/);
});

test('opening tasks and their epics preserves the originating iteration', async ({ page }) => {
  await page.goto('/iterations');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();

  const sprint = page.locator('.iteration-summary h2');
  const capacity = page.locator('.iteration-detail input[aria-label="Доступные часы"]');
  const task = page.getByRole('button', { name: demo.task });
  const dialog = page.getByRole('dialog', { name: 'Карточка рабочего элемента' });
  await expect(sprint).toHaveText('Демо итерация');
  await capacity.fill('17');
  await task.click();
  await expect(dialog.getByRole('heading', { name: demo.task })).toBeVisible();
  await expect(sprint).toHaveText('Демо итерация');
  await expect(capacity).toHaveValue('17');
  await dialog.getByRole('button', { name: `Эпик «${demo.epic}»` }).click();
  await expect(dialog.getByRole('heading', { name: demo.epic, level: 2, exact: true })).toBeVisible();
  await expect(sprint).toHaveText('Демо итерация');
  await page.goBack();
  await expect(dialog.getByRole('heading', { name: demo.task })).toBeVisible();
  await dialog.press('Escape');
  await expect(page).toHaveURL(/\/iterations$/);
  await expect(capacity).toHaveValue('17');

  await page.locator('.iteration-link.active').click();
  await expect(page).toHaveURL(/\/iterations\/[\w-]+$/);
  const iterationUrl = page.url();
  await task.click();
  await expect(dialog).toBeVisible();
  await page.reload();
  await expect(sprint).toHaveText('Демо итерация');
  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).first().click();
  await expect(page).toHaveURL(iterationUrl);
  await expect(task).toBeVisible();
});

test('a filtered board keeps epic navigation and item tabs in reach', async ({ page }, testInfo) => {
  await page.goto('/board');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();

  const assignee = page.getByRole('combobox', { name: 'Исполнитель', exact: true });
  const member = '11111111-1111-1111-1111-111111111111';
  await assignee.selectOption(member);
  const card = page.getByRole('group', { name: demo.task });
  await card.getByRole('button', { name: `Эпик «${demo.epic}»` }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Карточка рабочего элемента' });
  await expect(dialog.getByRole('heading', { name: demo.epic, level: 2, exact: true })).toBeVisible();
  await dialog.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(assignee).toHaveValue(member);

  await card.press('Enter');
  const tabs = dialog.getByRole('tablist');
  await expect(tabs.getByRole('tab', { name: 'Основное' })).toHaveAttribute('aria-selected', 'true');
  const panel = dialog.getByRole('tabpanel');
  const description = dialog.getByRole('textbox', { name: /Описание/ });
  const properties = dialog.getByRole('complementary', { name: 'Свойства задачи' });
  await expect(properties.getByLabel('Исполнитель')).toHaveValue(member);
  const contentBox = (await description.boundingBox())!;
  const propertyBox = (await properties.boundingBox())!;
  if (testInfo.project.name === 'mobile') expect(propertyBox.y).toBeGreaterThan(contentBox.y + contentBox.height);
  else expect(propertyBox.x).toBeGreaterThan(contentBox.x + contentBox.width);
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
  await expect(tabs).toBeInViewport({ ratio: 1 });
  await tabs.getByRole('tab', { name: 'Основное' }).press('ArrowRight');
  await expect(panel.getByText('Демо комментарий')).toBeInViewport();
  await expect(dialog.getByLabel('Название', { exact: true })).toBeHidden();
  await tabs.getByRole('tab', { name: 'Комментарии' }).press('End');
  await expect(tabs.getByRole('tab', { name: 'История' })).toBeFocused();
  await expect(panel).toHaveAccessibleName('История');
});
test('create a task, discuss it, log time and change status in a batch',async ({page}, testInfo)=>{
  await page.goto('/backlog');
  await page.locator('#username').fill(process.env.TRACKER_E2E_USER || 'lead');
  await page.locator('#password').fill(process.env.TRACKER_E2E_PASSWORD || 'demo12345');
  await page.locator('#kc-login').click();
  await page.getByRole('button',{name:'＋ Создать элемент'}).click();
  const title=`E2E task ${Date.now()}`;
  await page.getByLabel('Название',{exact:true}).fill(title);
  await page.getByLabel('План, ч',{exact:true}).fill('4');
  await page.getByRole('dialog').getByPlaceholder('Начните вводить название…').fill(demo.epic);
  await page.getByRole('button', { name: 'Эпик · ' + demo.epic, exact: true }).click();
  await page.getByRole('button',{name:'Создать',exact:true}).click();
  await expect(page).toHaveURL(/\/work-items\//);
  const id=new URL(page.url()).pathname.split('/')[2];
  const dialog = page.getByRole('dialog', { name: 'Карточка рабочего элемента' });
  await dialog.getByLabel('Название', { exact: true }).fill(`${title} — проверено`);
  await dialog.getByRole('tab', { name: 'Комментарии' }).click();
  await dialog.getByPlaceholder('Написать комментарий').fill('Проверено на демо-стенде');
  await dialog.getByRole('button', { name: 'Отправить' }).click();
  await expect(dialog.getByText('Проверено на демо-стенде', { exact: true })).toBeVisible();
  await dialog.getByRole('tab', { name: 'Трудозатраты' }).click();
  await dialog.getByRole('spinbutton', { name: 'Часы' }).fill('1.5');
  await dialog.getByRole('button', { name: 'Добавить время' }).click();
  await expect(dialog.locator('.activity').getByText('1,5 ч')).toBeVisible();
  await dialog.getByRole('tab', { name: 'Основное' }).click();
  await expect(dialog.getByLabel('Название', { exact: true })).toHaveValue(`${title} — проверено`);
  await dialog.getByRole('button', { name: 'Сохранить изменения' }).click();
  await expect(dialog.getByRole('heading', { name: `${title} — проверено`, exact: true })).toBeVisible();
  const result=await page.evaluate(async ({id})=>{
    const key=Object.keys(sessionStorage).find(key=>key.startsWith('oidc.user:'))!;
    const token=JSON.parse(sessionStorage.getItem(key)!).access_token;
    const call=async (path:string,body:unknown)=>{
      const response=await fetch(`/api/v1${path}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(!response.ok) throw new Error(`${path}: ${response.status}`); return response.json();
    };
    const response=await fetch(`/api/v1/work-items/${id}`,{headers:{Authorization:`Bearer ${token}`}}); const item=await response.json();
    return call('/work-items/bulk',{operation:'status',value:'00000000-0000-0000-0000-000000000102',items:[{id,version:item.version}]});
  },{id});
  expect(result.results[0].success).toBe(true);
  await page.reload();
  await dialog.getByRole('tab', { name: 'Комментарии' }).click();
  await expect(page.getByText('Проверено на демо-стенде',{exact:true})).toBeVisible();

  await page.goto('/board');
  const columns = page.locator('.board-column');
  const inProgress = columns.filter({ has: page.locator('.column-head strong', { hasText: 'В работе' }) });
  const review = columns.filter({ has: page.locator('.column-head strong', { hasText: 'На проверке' }) });
  const card = page.locator('.board-card').filter({ hasText: title });
  await expect(inProgress.locator('.board-card').filter({ hasText: title })).toBeVisible();
  await card.press('ArrowRight');
  await expect(review.locator('.board-card').filter({ hasText: title })).toBeVisible();
  if (testInfo.project.name === 'mobile') {
    await card.getByRole('combobox', { name: /Переместить/ }).selectOption({ label: 'В работе' });
  } else {
    await card.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const source = (await card.boundingBox())!;
    const target = (await inProgress.boundingBox())!;
    // Keep both ends of the drag visible even when the column heading is above the viewport.
    await card.dragTo(inProgress, {
      sourcePosition: { x: 12, y: 12 },
      targetPosition: { x: target.width / 2, y: source.y - target.y + 12 },
      steps: 12,
    });
  }
  await expect(inProgress.locator('.board-card').filter({ hasText: title })).toBeVisible();
});
