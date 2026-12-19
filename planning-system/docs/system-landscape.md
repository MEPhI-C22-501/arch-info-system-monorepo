# Интеграционный ландшафт Planning System

[Документ о месте Planning в монорепозитории](operations/context.md) содержит границы владения, условия обмена и порядок проверки. [ПМИ](operations/pmi.md) описывает ожидаемые изменения у соседей.

```mermaid
flowchart LR
  U["Браузер"] -->|"Команды и фильтры"| PS["Planning System · API и worker"]
  PS -->|"Проекты, график, XLSX"| U
  U <-->|"OIDC + PKCE"| KC["Keycloak"]
  KC -->|"JWKS, токены"| PS
  RM["Reference Manager"] -->|"HR, НСИ и профили"| PS
  PS -->|"GET /v1"| RM
  PS -->|"PUT план, DELETE отзыв"| TT["Task Tracker"]
  TT -->|"Квитанции, факт, итерации"| PS
  PS <-->|"Ключ, байты и ответ"| S3["MinIO / S3"]
  QA["QA"] -->|"GET release-context"| PS
  PS -->|"Релиз, веха, ссылки на итерации"| QA
  PS -->|"PlanActivated"| K["Kafka"]
  K -->|"Запросить обновление"| REP["Reports"]
  REP -->|"POST exports, GET страницы"| PS
  PS -->|"Срез портфеля"| REP
  PS <-->|"Снимки и журнал"| DB[("PostgreSQL Planning")]
```

Источник — [общий Compose](../../compose.modules.yaml). Отдельная поставка на 8080 использует имитацию TT и локальные файлы. Сервис внешних уведомлений в поставку не входит.
