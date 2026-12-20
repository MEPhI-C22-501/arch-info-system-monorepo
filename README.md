# arch-info-system-monorepo

Учебный монорепозиторий. Общая среда описана в [infra/README.md](infra/README.md).

## Проверка пяти подсистем

[Пройти сценарий от кадрового справочника до отчёта](TESTING.md). На каждом шаге указано, что открыть и с чем сверить результат. [Демонстрация Planning](planning-system/README.md) показывает, как проверить загрузку и изменения в базе.

![Обзор проекта и команды в Planning](planning-system/docs/operations/screens/workspace/projects.jpg)

Локальный демостенд со всеми пятью модулями и демонстрационными данными:

```bash
docker compose -f compose.demo.yaml --profile modules up -d --build --wait --wait-timeout 600
```

Интерфейсы доступны на localhost: Task Tracker — 3000, Reference Manager — 8084 (/admin/), Planning — 8085, QA — 8091, Reports — 8095 (/ui/). Вход обслуживает общий Keycloak на порту 8081. Демонстрационные настройки перечислены в `.env.example`.

QA отдельно поднимается командой `docker compose -f qa/compose.yaml up -d --build --wait qa-frontend`. Этот запуск также использует общий Keycloak.

### Planning: управление изменениями и годовой обзор

[Версионирование активных проектов, несколько исполнителей TT, Reports и стратегический экран](planning-system/docs/change-management/README.md).
