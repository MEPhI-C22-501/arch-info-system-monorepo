# Учётные записи демостенда

Пять модулей используют один realm Keycloak `arch-info-system`. Логин и пароль выбранной учётной записи подходят для входа во все пять модулей. Права определяются ролями клиента каждого модуля. [Пользователи и роли в Keycloak](../../keycloak/realm/desired.json)

## Логины и пароли

| Логин | Пароль локального демо по умолчанию | Пароль общего стенда на VM |
| --- | --- | --- |
| `member` | `localdemouserpass` | Значение `STAND_MEMBER_PASSWORD` в `.stand/.env` |
| `lead` | `localdemouserpass` | Значение `STAND_LEAD_PASSWORD` в `.stand/.env` |
| `admin` | `localdemouserpass` | Значение `STAND_ADMIN_PASSWORD` в `.stand/.env` |

При первом локальном запуске пароль берётся из `DEMO_USER_PASSWORD`. Повторная инициализация сохраняет пароли уже созданных пользователей. [Пример окружения](../../../.env.example) · [Значение по умолчанию в Compose](../../../compose.yaml) · [Создание пользователей](../../scripts/keycloak_converge.py)

На каждой VM генератор создаёт отдельные пароли для трёх учётных записей и записывает их в `.stand/.env` на этой машине. [Генератор конфигурации VM](../../scripts/prepare-stand.py) · [Передача паролей в Keycloak](../../stand/compose.override.yaml)

## Адреса и роли

| Модуль | Локальный вход | Вход через доменный HTTPS-шлюз | `member` | `lead` | `admin` |
| --- | --- | --- | --- | --- | --- |
| Task Tracker | <http://localhost:3000> | `https://tracker.<домен>` | `MEMBER` | `LEAD` | `ADMIN` |
| Planning | <http://localhost:8085> | `https://planning.<домен>` | `TEAM_MEMBER` | `PLANNER`, `PROJECT_MANAGER`, `cost.read`, `cost.write` | `PORTFOLIO_OWNER`, `MODULE_ADMIN`, `RESOURCE_MANAGER` |
| QA | <http://localhost:8091> | `https://qa.<домен>` | `qa-tester` | `qa-lead` | `qa-admin` |
| Reference Manager | <http://localhost:8084/admin/> | `https://reference.<домен>/admin/` | `reference-reader` | `reference-reader` | `reference-admin`, `reference-hr-admin` |
| Reports | <http://localhost:8095/ui/> | `https://reports.<домен>/ui/` | `reports-member` | `reports-project-manager`, `cost.read` | `reports-admin`, `reports-analyst` |

`<домен>` — домен общего стенда, заданный при подготовке VM. [Локальные порты в Compose](../../../compose.modules.yaml) · [Маршруты HTTPS-шлюза](../../stand/gateway.conf.template) · [Сценарий демонстрации](demo.md)

На [учебной VM](http://212.193.187.29/) ссылки ведут на HTTP-порты. Используйте только демонстрационные данные и выданные для этого стенда пароли. Перечисленные роли соответствуют начальному состоянию каталога. Составная роль `superadmin` в эти назначения не входит.
