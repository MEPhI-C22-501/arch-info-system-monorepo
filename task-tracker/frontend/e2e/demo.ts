// Planning publishes new titles for the same seeded IDs on the five-module demo.
export const demo = process.env.TRACKER_E2E_SHARED_DEMO === 'true'
  ? { task: 'Интерфейс', epic: 'Планирование' }
  : { task: 'Демо задача в работе', epic: 'Демо эпик' };
