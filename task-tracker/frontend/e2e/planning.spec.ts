import { test, expect } from '@playwright/test';

for (const type of ['PROJECT', 'EPIC']) {
  test(`Planning ${type} supports operational edits and projects cannot be created locally`, async ({ page }) => {
    await page.addInitScript(() => {
      const key = 'oidc.user:http://localhost:8081/realms/arch-info-system:task-tracker';
      sessionStorage.setItem(key, JSON.stringify({ access_token: 'fixture', expires_at: Date.now() / 1000 + 300 }));
    });
    const data: Record<string, unknown> = {
      me: { userId: 'lead', roles: [], permissions: ['item.read', 'item.update', 'item.create', 'item.status'] },
      types: ['PROJECT', 'EPIC', 'TASK'].map(type => ({ type, enabled: true })),
      statuses: ['Бэклог', 'В работе'].map(name => ({ id: name, name, active: true })),
      priorities: ['Средний', 'Высокий'].map(name => ({ id: name, name, active: true })),
      users: [{ id: 'lead', name: 'Лид', active: true }],
      'work-items': { items: [], totalPages: 0, total: 0 },
      'work-items/imported': {
        id: 'imported', type, title: 'Публикация', description: '', planningManaged: true, version: 3, iterationId: null,
        statusId: 'Бэклог', priorityId: 'Средний', plannedHours: 8, directPlannedHours: null,
        children: [{ id: 'child', title: 'Работа', type: 'TASK' }],
      },
    };
    await page.route('**/api/v1/**', route => {
      const path = new URL(route.request().url()).pathname.slice('/api/v1/'.length);
      return route.fulfill({ json: data[path] ?? [] });
    });
    await page.goto('/work-items/imported');
    const card = page.getByRole('dialog');
    await expect(card.getByLabel('Название')).toBeDisabled();
    await card.getByLabel('Исполнитель').selectOption('lead');
    await card.getByLabel('Статус').selectOption('В работе');
    await card.getByLabel('Приоритет').selectOption('Высокий');
    await card.getByLabel('Плановая оценка').fill('12.5');
    const patch = page.waitForRequest(req => req.method() === 'PATCH');
    await card.getByText('Сохранить изменения').click();
    expect((await patch).postDataJSON()).toEqual({
      assigneeId: 'lead', statusId: 'В работе', priorityId: 'Высокий', plannedHours: '12.5', version: 3,
    });
    await card.getByLabel('Закрыть', { exact: true }).click();
    await page.getByText('Создать элемент', { exact: false }).click();
    const options = page.getByRole('dialog').getByLabel('Тип').locator('option');
    await expect(options).toHaveText(['Эпик', 'Задача']);
    await page.getByRole('dialog').getByLabel('Название').fill('Локальная задача');
    await page.getByRole('button', { name: 'Создать', exact: true }).click();
    await expect(page.getByText('Выберите эпик')).toBeVisible();
  });
}
