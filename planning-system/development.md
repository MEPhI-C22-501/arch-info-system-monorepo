# Разработка и запуск

Запуск без Docker требует кодировки UTF-8. В PowerShell задайте `$env:PYTHONUTF8="1"`. Отдельно запустите `python -m server.worker` в той же папке с теми же переменными, включая INTEGRATION_MODE=mock. Без него доставка останется PENDING. На Windows для часового пояса Europe/Moscow нужны данные IANA (пакет tzdata).

## Поставка и границы

FastAPI раздаёт [компактный UI](ui/app/app.js) и объединяет 27 операций основного [OpenAPI](docs/contracts/openapi.json) с 22 операциями [дополнительного](docs/contracts/runtime.openapi.json). Доступны три раздела и до 12 инструментов. [Прототип](ui/prototype/index.html) автономен. Действующие настройки сведены в [руководстве администратора](docs/operations/admin.md).

[storage.py](server/storage.py) создаёт таблицы через SQLAlchemy (описание 001), применяет защиту PostgreSQL [002](migrations/002-baseline-guard.sql) и бюджет часов [003](migrations/003-project-hour-budget.sql). Готовность проверяет версию 3. Таблицы records, request_results, audit и schema_versions хранят снимки и служебные данные. 24 нормализованные таблицы остаются проектным решением.

[Сценарий приёмки](docs/integration-demo.md) использует общий Compose с Keycloak,
Reference Manager, Task Tracker, QA и Reports. Отдельный Compose Planning запускает
учебный seed, demo-вход и mock TT. Расчёт даты использует подтверждённые слоты
после текущего дня. При нехватке слотов возвращается `WORKING_CALENDAR_FINISH`.
Методика денег, уведомления и границы эксплуатационных проверок изложены
в сценарии приёмки. PostgreSQL restore и minikube/PVC проверяются отдельными командами.

## Docker Compose

Из корня репозитория:

```sh
docker compose -f planning-system/compose.yaml up --build
```

http://localhost:8080; PostgreSQL внутри сети. Среда dev с синтетическими
данными; API — non-root uid 10001, база и файлы — volumes. Дополнительные
настройки dev — .env.example (не класть реальные секреты в Git).
Остановка: `docker compose -f planning-system/compose.yaml down` сохраняет данные.
`down -v` удаляет только данные этого локального набора; применять для повторной
чистой установки сознательно. Для изолированного имени используйте `-p planning-demo`.

## Проверки без Docker

Python 3.12 или проверенный локальный Python 3.14.3:

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r planning-system/server/requirements.txt -r planning-system/scripts/requirements-docs.txt
python planning-system/scripts/validate-docs.py
python -m pytest planning-system/tests -q
python planning-system/scripts/audit-traceability.py
```

Unit/API-прогон по умолчанию использует изолированную SQLite; проверка PostgreSQL
задаётся TEST_DATABASE_URL и должна указывать **отдельную тестовую БД**: fixture
очищает свои records/request_results/audit перед каждым тестом. Не указывать
демонстрационную или общую БД. Локальный старт без контейнера из planning-system:

```sh
APP_ENV=development AUTH_MODE=demo DATABASE_URL=sqlite:///./planning-dev.db DEMO_SEED=true INTEGRATION_MODE=mock STORAGE_MODE=local uvicorn server.app:app --port 8080
```

SQLite — запасной dev-режим, не доказательство PostgreSQL locking/trigger.
Браузерный тест на чистом Compose-наборе (меняет синтетические данные):

```sh
npm install --prefix /tmp/planning-browser playwright@1.58.2
/tmp/planning-browser/node_modules/.bin/playwright install chromium
PLAYWRIGHT_MODULE=/tmp/planning-browser/node_modules/playwright/index.mjs node planning-system/scripts/check-app.mjs
```

Скриншоты и JSON-отчёт — artifacts/. Прототип проверяется отдельным
scripts/check-prototype.mjs; его результат не подменяет browser test приложения.

## Общий стенд: OIDC и реальные adapters

### Reference Manager: чтение и текущий кадровый кэш

Клиент [reference_manager.py](server/reference_manager.py) соответствует ответу
RM от 04.11 в #143. Контракт employee в текущем дереве имеет версию 1.3.0. Адаптер читает profiles и семь коллекций employees, assignments,
positions, org_units, absences, project_roles, grades с общим readTime, pageSize/pageToken и
allowDeleted=true. Внешний ключ — numeric id; внутренний ключ PS — employees/{id},
account_user_id сохраняется отдельно как Keycloak subject. Зарплаты не запрашиваются.

Настройте RM_BASE_URL (HTTPS, заканчивается /v1) и RM_TOKEN (только development) либо
RM_TOKEN_URL/RM_CLIENT_ID/RM_CLIENT_SECRET для client_credentials. Клиент —
planning-service, роль RM — reference-hr-reader. Значения выдаются вне Git.
Для отдельного локального стенда RM разрешены APP_ENV=development,
RM_LOCAL_HTTP=true и адрес фактического порта RM. В общем демо с хоста доступен http://localhost:8084/v1, из контейнера — http://reference-manager:8080/v1. В staging HTTP запрещён.

Проверка источника без записи в БД PS:

```sh
python planning-system/scripts/check-reference-manager.py
```

Отчёт artifacts/reference-manager-report.json содержит counts/readTime/SHA-256,
без токенов, ФИО и содержимого справочников. Отказ источника даёт ненулевой код
завершения и passed=false. Проверка локальных HTTP-fixtures не считается живым RM.

Для обновления кэша задайте DATABASE_URL именно нужного экземпляра PS и добавьте
`--sync` к проверке либо выполните из planning-system:

```sh
python -m server.manage sync-hr
```

Сначала читаются и проверяются семь коллекций и профили, затем единой транзакцией
обновляется текущий кэш. При отказе страницы, конфликте/откате revision или
неоднозначном account_user_id прежний кэш сохраняется. Rename меняет отображаемое
имя; увольнение/удаление/исчезновение запрещает новые назначения. Исторические
планы, baseline и собственная доступность PS не переписываются. HR-периоды и
отсутствия сохраняются как входы; часы и нормы автоматически из них не выводятся.

В development задайте HR_MODE=real в API PS. Вне development это режим по
умолчанию; demo и неизвестный HR_MODE блокируют запуск. Без кэша, среза не
старше часа и допустимого сотрудника новые/изменённые назначения, их
подтверждение, перенос дат, отправка на согласование и активация отклоняются.
Отмена и неизменённые исторические строки доступны. Экран назначений показывает
состояние/время кэша и недоступных для назначения сотрудников. Запуск sync-hr —
однократный; для реального стенда Infra настраивает повтор не реже раза в час,
с новым service token. В локальной демонстрации без HR_MODE=real остаётся
явный учебный набор. Календарь и ставки ведёт PS, методика D-07 открыта.

### Локальная проверка ETL с кодом Reports

```sh
python -m pytest planning-system/tests/test_export_integration.py -q
```

Используется настоящий Client/adapter/planning_extract/load из Reports и API PS.
HTTP-транспорт направляет запросы в FastAPI TestClient; авторизация синтетическая,
DWH — изолированная SQLite. Fixture содержит ACTIVE/SUPERSEDED, две недели
demand, разные статусы allocation/availability, PARTIAL и явно синтетический
COMPLETE forecast. Проверяются 24 строки/12 страниц по 2, counts, повтор
POST/страниц, cost.read/null, перепланирование без удвоения, архивирование с
историей, EXPIRED без продвижения checkpoint и отказ второй страницы с повтором.
Это воспроизводимая локальная регрессия, общий T-INT-08 с OIDC/S-06/CronJob
и PostgreSQL DWH принимается отдельно вместе с Reports.

### Локальная демонстрация OIDC по замечанию 1.1 PR #154

Запуск с `compose.oidc.yaml` описан в README. Keycloak 26.7.4 импортирует
`dev/keycloak-realm.json`; шесть пользователей соответствуют ролям R-01…R-06,
их стабильные sub совпадают с владельцем и руководителем synthetic seed.
Клиент planning-web допускает только Authorization Code + PKCE S256, redirect
http://localhost:8080/ и этот web origin; password grant у него отключён.
Отдельный planning-smoke разрешает password grant только для локальной
автоматической проверки и выдаёт JWT на 5 секунд. В общий realm его не переносить.

```sh
python planning-system/scripts/check-oidc.py
PLAYWRIGHT_MODULE=/tmp/planning-browser/node_modules/playwright/index.mjs node planning-system/scripts/check-oidc-browser.mjs
```

Первый smoke проверяет реальный JWT планировщика (200), отсутствие роли (403),
demo-токен (401) и тот же настоящий JWT после истечения (401). Второй проходит
браузерный redirect, форму Keycloak и PKCE, затем читает workspace API.
Оба запускаются отдельным заданием oidc в CI. Локальные credentials и claims
относятся только к synthetic fixture; реальные HR account IDs ими не заменяются.

Публичный issuer — http://localhost:8081/realms/arch-info-system. API читает discovery/JWKS
через внутреннее имя keycloak; issuer в metadata и JWT всё равно сравнивается
с публичным адресом. Для этого добавлены OIDC_DISCOVERY_URL и OIDC_JWKS_URL.
OIDC_LOCAL_HTTP=true допускает HTTP только при APP_ENV=development и только
для localhost/127.0.0.1/keycloak. В staging/production всегда требуется HTTPS,
даже при установленном флаге; unit-регрессии проверяют эту границу.
При переходе с базового Compose пересоздайте api этой же командой; миграции
и seed сохраняют существующий локальный набор. Этот режим не подтверждает
выдачу общих клиентов, S3, Kafka и T-INT-01.

### Конфигурация общего стенда

Compose здесь — dev. Для общего стенда Infra предоставляет конфигурацию по
[160](docs/160.integration-plan.md): APP_ENV=staging, AUTH_MODE=oidc,
OIDC_ISSUER (HTTPS), OIDC_AUDIENCE, OIDC_CLIENT_ID и redirect URI web клиента.
Браузер использует Authorization Code + PKCE/state, API проверяет RS256,
issuer/audience/exp/iat/sub и claims. Требуются portfolio_ids/project_ids/
employee_ids и логические роли из 070; токены сервисов имеют S-03/S-06/S-07 и
publication.read/ack, facts.write, reports.read/export, qa.read соответственно.
Администратор не получает бизнес-права. cost.read и cost.write выдаются отдельно.

Для S3: STORAGE_MODE=s3, S3_ENDPOINT (HTTPS), S3_BUCKET, S3_REGION,
AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY через Secret. Ошибка реального сервиса
возвращает 503, автоматического переключения на mock нет. API отвечает файлом
после проверки прав, force attachment и nosniff.

В compose.modules.yaml заданы INTEGRATION_MODE=real, TT_BASE_URL с /api/v1, TT_TOKEN_URL, TT_CLIENT_ID и TT_CLIENT_SECRET, TT_MAPPING_APPROVED=true. Без TT_TOKEN_URL адаптер использует TT_TOKEN. Worker делает PUT /planning/projects/{externalId}, проверяет applied/already-applied, при архивировании обрабатывает отзыв DELETE. Пять попыток включают первую. В режиме TT_FACTS_POLL=true факты читаются из /facts каждые 30 с, POST /integrations/task-events вернёт 409 авторизованному отправителю. В альтернативном режиме HTTP-вход принимает четыре типа абсолютных срезов. Kafka передаёт PlanActivated в Reports. [Схема](docs/operations/context.md) показывает получателей.

CURSOR_SECRET на общем стенде — случайный секрет минимум 32 символа.
ALLOWED_ORIGINS — точные web origins, без wildcard. В production/dev shared
не разрешать demo-переключение, local storage и synthetic seed. Секреты не
публиковать в GitHub Actions артефактах; workflow поставляет только тестовые значения.

## Minikube

Манифест [stand.yaml](deploy/minikube/stand.yaml) относится к **локальному dev**,
использует demo auth/local files; не копировать его на общий staging без
конфигурации Infra. [Secret template](deploy/minikube/secret.template.yaml) пустой.

```sh
minikube image load planning-system:local
kubectl apply -f planning-system/deploy/minikube/stand.yaml
```

Создать planning-secret в namespace arch-planning-system из локального неотслеживаемого
env-файла с DB_PASSWORD, DATABASE_URL=postgresql+psycopg://planning:...@postgres:5432/planning,
CURSOR_SECRET. Не применять пустой template как работающий Secret. Затем:

```sh
kubectl -n arch-planning-system wait --for=condition=complete job/planning-migrate --timeout=120s
kubectl -n arch-planning-system rollout status deployment/planning-api
kubectl -n arch-planning-system port-forward service/planning-api 8080:8000
```

Для Ingress включить addon ingress и добавить planning.local в локальное разрешение
имён на IP minikube. Readiness проверяет миграции/БД; liveness не зависит от соседей.
PostgreSQL PVC сохраняется после перезапуска pod. Фактический minikube/restore
прогон фиксируется отдельно, наличие YAML не считается passed.

Повторяемая проверка отдельного dev-кластера после развёртывания:

```sh
python planning-system/scripts/check-minikube.py --context <имя-dev-кластера> --restart --ingress
```

Нужен включённый addon ingress и доступный kubectl того же minor Kubernetes.
При отдельном kubeconfig задайте KUBECONFIG. Скрипт принимает только
APP_ENV=development/AUTH_MODE=demo, использует собственные синтетические проект
и файл, проверяет Bound PVC, повтор seed, перезапуск postgres-0/API и маршрут
planning.local через ingress-nginx. Порт открывается только на 127.0.0.1 и
закрывается после проверки. JSON-доказательство — artifacts/minikube-report.json.
Инструкция установки — [официальная документация minikube](https://minikube.sigs.k8s.io/docs/start/).

## Локальная резервная копия и восстановление

После browser test, когда уже есть ACTIVE baseline:

```sh
python planning-system/scripts/check-restore.py --project <имя-compose-набора>
```

Проверка требует отдельный синтетический dev-набор. На время сравнения
останавливается только его worker; pg_dump восстанавливается в новую временную
БД. Сверяются records/audit/request_results и неизменяемость baseline, затем
клон удаляется и worker возвращается в исходное состояние. Исходная БД не
заменяется. Отчёт содержит хеш копии и измеренные длительности, без секретов
или содержимого данных. Это проверка локального восстановления; RPO/RTO и
копии S3 на общем стенде принимаются отдельно с Infra.

## Карточки проектов, назначения и Excel

В разделе «Портфель и проекты» каждый доступный проект показан отдельной карточкой.
Поиск по названию/коду, статус проекта и период применяются к карточкам и к кнопке
«Выгрузить по фильтрам · Excel». Период означает пересечение с горизонтом **последней**
версии плана. Проект без плана не включается, если задан период.
Форма создания проекта находится над карточками. Выбранный проект сохраняется
на время сеанса вкладки и восстанавливается после OIDC-входа только при наличии прав.

В «Потребности» можно задать отдельную потребность для каждой листовой работы.
В «Доступности и назначениях» выбираются работа/потребность, сотрудник из списка,
дата внутри периода потребности и часы. Новое назначение имеет статус PROPOSED.
В черновике R-02/R-04 могут сменить сотрудника или отменить назначение; изменение
подтверждённого назначения требует повторного подтверждения. R-04 работает только
со своими сотрудниками. R-03 не получает прав редактирования назначений.

Список сотрудников строится из доступных записей доступности в портфеле и локального
кадрового кэша, если он заполнен; в dev показаны два явно демонстрационных сотрудника.
Это не объявляет реальную интеграцию с Reference Manager выполненной. Идентификатор
сотрудника не вводится вручную и не заменяется Keycloak sub.

Excel проектов доступен R-01/R-02/R-03; Excel назначений — также R-04, но только
по его ресурсам. Фильтры назначений: проект, сотрудник, статус и включительный
период дат. Выгружается последняя версия каждого доступного проекта, история
версий не суммируется. Файл содержит лист данных и лист «Фильтры», даты и часы
имеют соответствующие типы, заголовок закреплён и включён автофильтр Excel.
При отсутствии совпадений сохраняется файл с заголовками. Текст из пользовательских
полей сохраняется как текст, без исполнения формул. Максимум 50 000 строк — при
превышении нужно сузить фильтры. Денежные и кадровые закрытые поля в эти файлы не входят.

API: GET /api/v1/project-cards, GET /api/v1/assignments,
GET /api/v1/resource-options?projectId=..., POST/PATCH назначений версии,
GET /api/v1/downloads/projects.xlsx и /api/v1/downloads/assignments.xlsx.
Пользовательские XLSX не меняют контракт immutable batch ETL Reports.
Спецификация — docs/contracts/runtime.openapi.json.

### Формы планирования и живая диаграмма Ганта

Руководитель выбирается через GET `/api/v1/planning-options?portfolioId=...`.
Источник: руководители существующих проектов и записи локального кадрового кэша
`manager` (`id`, `subject`, `displayName`, привязка к портфелю). В development
добавлена существующая учебная учётная запись `demo-R-03` / `manager`.
Новые пользователи Keycloak этим списком не создаются. R-03 может назначить
только себя; R-01/R-02 выбирают доступного руководителя. Специализации и грейды —
локальный именованный справочник Planning System, не живая интеграция Reference Manager.

В декомпозиции, потребностях и Ганте есть переключатель проекта. Форму новой
работы видно сразу; можно выбрать тип, родителя и сроки. Горизонт плана меняется
отдельно. Часы потребностей суммируются по листу и вверх по структуре. Работа
с потребностью не может стать родителем без предварительного переноса потребности.
Утверждённые/активные версии не редактируются: интерфейс предлагает сценарий.

GET `/api/v1/project-timeline?projectId=...` возвращает реальные работы и зависимости
последней версии только доступного проекта, без ставок, бюджета и назначений.
Гант отображает иерархию, даты, вехи и FS-стрелки, имеет три масштаба и прокрутку.
Щелчок по полосе открывает сроки; изменение доступно только в черновике.
Сервер проверяет горизонт, иерархию, потребности и FS-зависимости. Календаря государственных праздников нет; рабочие дни
для FS — понедельник–пятница, как в существующем домене.

Регрессионный маршрут: `APP_URL=... PLAYWRIGHT_MODULE=... node
planning-system/scripts/check-workflows.mjs` на отдельной demo-базе. Создаёт два
тестовых проекта и проверяет их изоляцию, формы, Гант и обе фильтрованные XLSX.


### Перетаскивание и синхронизация сроков

В черновике полоса Ганта переносится мышью целиком, её края меняют начало/окончание.
Веха переносится как одна дата; группа перемещается вместе с дочерними работами.
Стрелки влево/вправо на сфокусированной полосе переносят работу на один день.
Два range-бегунка управляют масштабом и горизонтальной прокруткой.

PATCH `/api/v1/versions/{versionId}/timeline` принимает `itemId`, `start`, `finish`,
If-Match и Idempotency-Key. Одной транзакцией обновляются даты работы, вложенных
работ при переносе группы, FS-последователей (только вперёд), периоды потребностей
и даты назначений. Родительские интервалы расширяются при необходимости, но
горизонт плана автоматически не меняется. При растягивании группы дочерние работы
должны оставаться внутри её дат. Часы не изменяются; назначение на выходной само
по себе не запрещено, но потребует доступности на новую дату. Сдвиг сбрасывает
подтверждение затронутых назначений в PROPOSED, CANCELLED сохраняется. Доступность
кадров не переносится и согласование ресурсов выполняется заново.

Даты в декомпозиции и редакторе Ганта используют ту же операцию. Ошибка или
устаревшая ревизия откатывает всю операцию; интерфейс перечитывает серверные данные.
Циклы между иерархией и зависимостями и выход за горизонт дают 422 без частичного
сохранения. Активные и утверждённые версии остаются неизменяемыми.


### Общая Excel-книга проектов и сотрудников

В портфеле кнопка «Все проекты и сотрудники · Excel» вызывает
GET `/api/v1/downloads/projects.xlsx` без экранных фильтров и включает все
доступные пользователю проекты. Другая кнопка использует фильтры портфеля.
Обе создают полную книгу: «Проекты», «Работы и сотрудники», «Назначения»,
«Сотрудники», «Фильтры». При открытии выбран подробный лист «Работы и сотрудники».
В нём отдельная строка на каждое назначение; работа с несколькими сотрудниками
занимает несколько строк. Есть также строки без назначений и проекты без работ.
Лист «Сотрудники» агрегирует уникальные работы и проекты и часы без CANCELLED;
отменённые часы показаны отдельно. Потребности и часы работ не суммируются
повторно по сотрудникам. Все листы используют последнюю версию проекта,
включая черновики. Фильтр периода в этой книге выбирает проекты по пересечению
горизонта плана; детализация содержит все работы выбранных проектов.
Ограничение — 50 000 строк на лист, права видимости прежние, R-04 общая книга
проектов недоступна. Пользовательские строки сохраняются текстом, формулы не
исполняются. В книгу входят бюджет в человеко-часах и сравнение версий. Ставки, денежные суммы и закрытые кадровые поля исключены.


### Цвета действий и персональная выгрузка

Обычные действия выделены голубым, основные — синим, Excel — синим,
удаление/отмена/возврат — красным. Недоступные действия серые, фокус контрастный.
Полосы Ганта сохраняют собственные цвета и жесты.

GET `/api/v1/export-options` отдаёт сотрудников с назначениями в доступных
проектах. Фильтр `employeeId` в project-cards и projects.xlsx выбирает связанные
проекты; подробные листы XLSX содержат только работы и назначения выбранного
сотрудника (включая явно помеченные CANCELLED), а не всех участников его проектов.
Другие фильтры (поиск, статус проекта, пересечение горизонта) применяются совместно.
«Выгрузить по фильтрам · Excel» использует значения полей; «Все проекты и
сотрудники · Excel» явно их игнорирует. При пустых фильтрах данные этих файлов
совпадают. Без совпадений возвращаются листы с заголовками, без чужих строк.

Кнопка выгрузки по фильтрам скрыта при пустых полях и появляется сразу после ввода/выбора хотя бы одного фильтра. Очистка полей или «Сбросить» снова скрывает её; общая выгрузка остаётся доступной. Все кнопки Excel используют общий синий цвет действий.


### Группы проектов и следующие действия

Портфель разделён на «Активные проекты» (project.status ACTIVE) и «Неактивные
проекты» (остальные статусы), со счётчиками после фильтрации и состояниями пустых
групп. Статус проекта и статус последней версии плана показаны раздельно.
Карточка объясняет следующие действия и ведёт в конкретный раздел. У активного
проекта может быть новый DRAFT-сценарий: редактируется он, а не действующая baseline.
ON_REVIEW ведёт к согласованию, APPROVED — к активации для R-01, ACTIVE — к Ганту,
прогнозу и сценариям для R-02/R-03. Архив предлагает просмотр без редактирования;
завершённый проект — сроки и итоги. Ресурсному руководителю доступны его разделы.
workspace дополнен projectStatus, чтобы архивный проект не показывал редакторы
черновика. Переключение через кнопки карточки сохраняет выбранный проект.

## Проверка №5: единая команда и Reports fixture

```bash
python -m pip install -r planning-system/server/requirements.txt -r planning-system/scripts/requirements-docs.txt
python planning-system/scripts/verify.py
```

Команда возвращает ненулевой код при провале стадии и пишет
`artifacts/current-verification.json`: commit, SHA входного дерева, время,
результат каждой стадии, число тестов и skipped. Она не выдумывает живой RM/OIDC
или Kubernetes, если параметры не заданы. `artifact-index.json` перечисляет все
артефакты с SHA; старые без подтверждённого sourceCommit помечаются historical.

На уже запущенном **отдельном** demo Compose-стенде:

```bash
APP_URL=http://127.0.0.1:8080 PLAYWRIGHT_MODULE=/tmp/planning-browser/node_modules/playwright/index.mjs \
python planning-system/scripts/verify.py --integration-project planning-ci --browser
```

Браузерные сценарии создают/активируют учебные проекты; не запускайте их на
пользовательской базе. Восстановление проверяется в новой временной БД, исходная
БД не удаляется. Обычная команда без параметров выполняет протокольные тесты HR
с детерминированным транспортом, а `RM_BASE_URL` и клиент из окружения включают
реальное чтение. Результат не содержит секретов или персональных строк HR.

На отдельном OIDC-стенде (Compose overlay, порты 8080/8081):

```bash
PLAYWRIGHT_MODULE=/tmp/planning-browser/node_modules/playwright/index.mjs \
python planning-system/scripts/verify.py --oidc
```

Kubernetes требует явного `--kube-context`. CI использует тот же verify.py,
отдельный OIDC job и HTTP-пробу Reports; результаты отдельных стадий прилагаются
как артефакты, а не превращаются в успех только из-за наличия файла.

### Ответ Reports на EXPIRED, два токена и перепланирование

```bash
docker compose -p planning-ci -f planning-system/compose.yaml exec -T api \
  python -m server.manage reports-fixture
python planning-system/scripts/check-reports.py --compose-project planning-ci
```

Fixture разрешена только при APP_ENV=development и AUTH_MODE=demo. Она создаёт
отдельный портфель `10000000-0000-4000-8000-000000000147`, не переписывает ERP или
пользовательские проекты. Возвращаются projectId, expiredBatchId и точные counts.
В исходном состоянии: plan=2, demand=4, allocation=6, availability=10, forecast=2;
24 строки / 12 страниц при pageSize=2. Есть две недели потребности, ACTIVE и
SUPERSEDED, статусы назначений и доступности, PARTIAL и COMPLETE как явно
синтетические контрактные примеры, не результат производственного прогноза.

Токены: `demo-S-06` без стоимости и `demo-S-06-cost` с cost.read. У них разные
subject, Idempotency-Key не переносит денежные ответы между scope. OIDC их не
принимает; AUTH_MODE=demo запрещён вне development. expiredBatchId даёт
409 BATCH_EXPIRED. Runtime TTL остаётся 24 часа, административного HTTP-метода
для изменения срока чужой партии нет.

```bash
docker compose -p planning-ci -f planning-system/compose.yaml exec -T api \
  python -m server.manage reports-fixture --advance
```

Advance создаёт новую ACTIVE-версию, прежняя SUPERSEDED остаётся для истории;
текущие часы не удваиваются, старые партии не меняются. Повтор проверки может
добавить очередную версию только внутри этого fixture-портфеля.
Подробный протокол `reports-live-report.json` отмечает, что это локальный demo HTTP,
а не приёмка общего OIDC/S-06/CronJob. Условия соседних команд — в реестре.

### Повторная демонстрация ERP-A

При наличии черновика откройте «План-факт и прогноз» или Гант из карточки проекта.
Проверьте номер действующей версии в списке «Версия плана». Для проверки переноса
откройте последнюю версию. Из сравнения сценариев Гант открывается на последней
версии. Прогноз черновика в Reports не передаётся.

На общем стенде запишите исходный факт задачи и проекта в R-06 за одинаковый
период до внесения времени. После однократного добавления 1,25 ч проверьте
прирост на 1,25 ч. Для проекта с несколькими задачами итог может отличаться
от факта «Интерфейса». Сравнивайте текущую сумму оценок конечных задач
с планом R-06. Не сбрасывайте чужие трудозатраты ради начальных значений.

Стоимость округляется до сотых по правилу ROUND_HALF_UP. Корректировка равна
округлённой стоимости за вычетом бюджета. Прежние суммы большей точности
приводятся к этому формату при чтении, без перезаписи истории.

Для проверки загрузки убедитесь, что в /readyz сервиса Reports у sources.planning
значение loaded истинно, lastRejection пусто и dataAsOf соответствует новой
выгрузке. При 422 на выдаче страницы ищите в журнале planning-api строку
«Invalid export» с путём к полю и нарушенным правилом. Строки с ошибкой
не исключаются из партии.
