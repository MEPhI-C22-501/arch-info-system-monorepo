# Учётные записи демостенда

Пять модулей используют один realm Keycloak `arch-info-system`. Логин и пароль выбранной учётной записи подходят для входа во все пять модулей. Права определяются ролями клиента каждого модуля. [Пользователи и роли в Keycloak](../../keycloak/realm/desired.json#L440-L540)

## Логины и пароли

| Логин | Пароль локального демо по умолчанию | Пароль общего стенда на VM |
| --- | --- | --- |
| `member` | `localdemouserpass` | Значение `STAND_MEMBER_PASSWORD` в `.stand/.env` |
| `lead` | `localdemouserpass` | Значение `STAND_LEAD_PASSWORD` в `.stand/.env` |
| `admin` | `localdemouserpass` | Значение `STAND_ADMIN_PASSWORD` в `.stand/.env` |

При первом локальном запуске пароль берётся из `DEMO_USER_PASSWORD`. Повторная инициализация сохраняет пароли уже созданных пользователей. [Пример окружения](../../../.env.example#L8) · [Значение по умолчанию в Compose](../../../compose.yaml#L78) · [Создание пользователей](../../scripts/keycloak_converge.py#L303-L322)

На каждой VM генератор создаёт отдельные пароли для трёх учётных записей и записывает их в `.stand/.env` на этой машине. [Генератор конфигурации VM](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/blob/7fae43f8e6e6b63552f3471dbdfa3bc3f7fe2b37/infra/scripts/prepare-stand.py#L46-L68) · [Передача паролей в Keycloak](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/blob/7fae43f8e6e6b63552f3471dbdfa3bc3f7fe2b37/infra/stand/compose.override.yaml#L94-L99)

## Адреса и роли

| Модуль | Локальный вход | Вход на VM | `member` | `lead` | `admin` |
| --- | --- | --- | --- | --- | --- |
| Task Tracker | <http://localhost:3000> | `https://tracker.<домен>` | `MEMBER` | `LEAD` | `ADMIN` |
| Planning | <http://localhost:8085> | `https://planning.<домен>` | `TEAM_MEMBER` | `PLANNER`, `PROJECT_MANAGER` | `PORTFOLIO_OWNER`, `MODULE_ADMIN` |
| QA | <http://localhost:8091> | `https://qa.<домен>` | `qa-tester` | `qa-lead` | `qa-admin` |
| Reference Manager | <http://localhost:8084/admin/> | `https://reference.<домен>/admin/` | `reference-reader` | `reference-reader` | `reference-admin`, `reference-hr-admin` |
| Reports | <http://localhost:8095/ui/> | `https://reports.<домен>/ui/` | `reports-member` | `reports-project-manager`, `cost.read` | `reports-admin`, `reports-analyst` |

`<домен>` — домен общего стенда, заданный при подготовке VM. [Локальные порты в Compose](../../../compose.modules.yaml) · [Маршруты HTTPS-шлюза](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/blob/7fae43f8e6e6b63552f3471dbdfa3bc3f7fe2b37/infra/stand/gateway.conf.template#L25-L32) · [Сценарий демонстрации](demo.md)
