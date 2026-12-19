# Архитектура Planning System

## 1. Принципы

- Planning System является мастер-системой проектов и плановых версий.
- Task Tracker является мастер-системой задач и факта их исполнения.
- Keycloak используется как готовый компонент аутентификации; отдельный сервис входа
  не создается.
- Взаимодействия с Keycloak, HR, TT, QA, Reports и S3 определяет [общий Compose](../../compose.modules.yaml). Уведомления остаются требованием FR-14.
- Утвержденная версия плана неизменна.
- Обмен выполняется через версионированные API и идемпотентные события.

## 2. C4 Context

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

## 3. C4 Containers

FastAPI раздаёт статику ui/app и обслуживает /api/v1. Worker из того же образа отвечает за интеграции. Службы используют собственную PostgreSQL и приватный бакет. [Схема развёртывания](165.deployment-diagram.md).

## 4. Компоненты Planning Core

[Схема компонентов](150.component-diagram.md) показывает транзакции команд и расчёт в API, хранение и отдельные фоновые процессы. Границы обмена описаны в [операционном документе](operations/context.md).

## 5. Доменная модель

```mermaid
classDiagram
  class Project
  class PlanVersion {
    +version
    +status
    +dataAsOf
  }
  class PlanItem {
    +type
    +plannedHours
    +start
    +finish
  }
  class ResourceDemand {
    +role
    +grade
    +hours
  }
  class Allocation {
    +employeeId
    +hours
    +period
  }
  class TaskSnapshot {
    +externalTaskId
    +status
    +actualHours
    +changedAt
  }
  class ForecastSnapshot {
    +remainingHours
    +remainingDuration
    +budgetAdjustment
  }
  class Attachment {
    +objectKey
    +fileName
    +contentType
    +uploadedBy
  }

  Project "1" *-- "1..*" PlanVersion
  PlanVersion "1" *-- "0..*" PlanItem
  PlanItem "1" *-- "0..*" ResourceDemand
  ResourceDemand "1" o-- "0..*" Allocation
  Project "1" o-- "0..*" TaskSnapshot
  PlanVersion "1" o-- "0..*" ForecastSnapshot
  Project "1" o-- "0..*" Attachment
  PlanVersion "1" o-- "0..*" Attachment
```

## 6. Интеграционные события

При активации API сохраняет публикацию TT и сигнал PlanActivated в одной транзакции с версией. Worker независимо обрабатывает доставку в TT и Kafka. Запрос прогноза выполняется синхронно. Остальные схемы [каталога](135.event-catalog.md) включают целевые события и альтернативный HTTP-вход.

## 7. Развертывание

[Руководство администратора](operations/admin.md) различает автономное демо, OIDC, общий Compose и minikube. В конфигурации разработки есть тестовые значения. Для внешнего контура задайте собственные секреты.
