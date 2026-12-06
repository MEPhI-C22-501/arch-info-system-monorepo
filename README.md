# arch-info-system-monorepo

Учебный монорепозиторий. Общая среда описана в [infra/README.md](infra/README.md).

Локальный демостенд со всеми пятью модулями и демонстрационными данными:

```bash
docker compose -f compose.demo.yaml --profile modules up -d --build --wait --wait-timeout 600
```

Интерфейсы доступны на localhost: Task Tracker — 3000, Reference Manager — 8084 (/admin/), Planning — 8085, QA — 8091, Reports — 8095 (/ui/). Вход обслуживает общий Keycloak на порту 8081. Демонстрационные настройки перечислены в `.env.example`.

QA отдельно поднимается командой `docker compose -f qa/compose.yaml up -d --build --wait qa-frontend`. Этот запуск также использует общий Keycloak.
