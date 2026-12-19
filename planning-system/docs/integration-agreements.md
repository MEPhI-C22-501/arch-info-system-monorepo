# Реестр межкомандного принятия

**Действующая конфигурация.** Срез 8333811 описан в [матрице обмена](020.system-context.md) и [схеме](operations/context.md). В общем Compose активны PUT/DELETE и опрос TT, получение HR, чтение QA, Kafka PlanActivated и загрузчик Reports. Закрытие договорённости сторон, результаты прежних прогонов и наличие кода фиксируются раздельно. Датированные записи ниже относятся к указанным проверкам.

Актуализировано 06.12.2026 по реализации ветки и [приёмочному сценарию](integration-demo.md). Историческая база `2a4bbfb`, замечания
[PR #196](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/pull/196),
[Reports от 28.11](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/issues/147#issuecomment-7237569254).
Здесь различаются согласованный контракт, проверка кода и приёмка общего стенда.
Совместная приёмка подтверждается протоколами прогонов на соответствующем SHA.

| Связь | Состояние и доказательство | Оставшееся действие / владелец / контроль |
| --- | --- | --- |
| Infra INT-01/06 | Конфигурация `infra/keycloak/realm/desired.json` уже назначает planning-service роль reference-hr-reader и роль planning-service у TT. JWT проверяет только client roles своего приложения. Локальные OIDC/S3 проверки доступны | #142 без ответа; #163 описывает старый том Keycloak без ролей. Infra применяет convergence/migration к существующему realm, выдаёт секреты вне Git и подтверждает ACL. PS проверяет фактический JWT/200/403. Контроль 02.12 |
| Reference Manager INT-02, D-02/D-03 | Контракт принят по ответам 04.11 и новым уточнениям #143. Reader читает семь коллекций и profiles, валидирует ревизии/удаления; UI показывает STALE при отказе обновления. Роли/грейды принадлежат RM | Общее чтение после convergence Infra и совместный T-INT-02. PS предоставляет тесты, RM — источник, Infra — роль/секрет. Контроль 02.12 |
| Task Tracker INT-03, D-01 | ADR-017 закрепляет владение. Общий Compose выполняет PUT проекций и читает их факты через REST. Worker хранит редакцию факта, повторяет доставку и отзывает публикацию архивного проекта | Общий Compose проверяет новый проект и retire. Полный токен снимка для многостраничной сверки остаётся открытым |
| Reports INT-05/08, D-05 | schemaVersion 1.0.0, TTL 24 ч, ежедневная полная партия 02:00 Europe/Moscow, внеочередная по сигналу; владелец расписания Reports. Reports 28.11 подтвердил живой API/ETL и свежесть 0,8 с | PS предоставила воспроизводимую fixture, оба demo-токена, EXPIRED и advance. Reports повторяет T-INT-08 своим ETL; Infra выдаёт S-06/CronJob (#204/#158). Локальный fixture не равен общему OIDC/CronJob. Контроль 02.12 |
| QA INT-07, D-09 | release-context 1.1.0 читает утверждённый план и TT-итерации. Текущие проекции работ связывают итерацию с единственным релизом | QA проверяет соответствие пары. Неоднозначность помечается PARTIAL. Формальная межкомандная приёмка описана в #146 |
| Уведомления INT-04, D-04 | Схемы запроса/receipt и выбранный канал электронной почты описаны в приёмочном сценарии | Для подтверждённой доставки нужен Notification Service и его квитанция. Поставщика в общем Compose пока нет |

## Task Tracker D-01

Основание: [ADR-017](145.architecture-decisions.md#adr-017),
[контракт TT](../../task-tracker/docs/block-g-api-and-events/openapi.yaml),
[PlanningController](../../task-tracker/backend/src/main/java/ru/mephi/arch/tasktracker/PlanningController.java),
[Outbox](../../task-tracker/backend/src/main/java/ru/mephi/arch/tasktracker/Outbox.java).
Получено [подтверждение TT от 29.11](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/issues/145#issuecomment-7259188199),
код и протокол в [TT 168](../../task-tracker/docs/block-i-integration-and-deployment/168.consumer-contracts.md), PR #205 уже в main.

| Поле / операция | Решение PS и фактический TT | Состояние |
| --- | --- | --- |
| Проект | PS projectId UUID -> PUT /api/v1/planning/projects/{externalId}; TT хранит binding к своему UUID | Подтверждено TT 29.11; live PUT/receipt проверен владельцем |
| Плановый эпик | logicalItemId сохраняется между версиями; epics[].externalId -> проекция TT EPIC | Владение PS, операционное состояние TT |
| Версия | Plan.versionNumber -> body.version; planVersionId хранится в PS, не подменяет номер | TT отвергает старую/конфликтующую версию; повтор applied/already-applied |
| Задачи | FEATURE под EPIC публикуется как TASK. Единственный подтверждённый исполнитель фиксируется на активации как account subject из RM | При нескольких исполнителях TT получает карточку без assigneeId. Плановые назначения остаются в PS |
| Архив и отзыв | PS ставит в очередь DELETE /{externalId}?version=N, где N выше последней попытки публикации. TT помечает проекцию отозванной, как и элементы, пропущенные в следующем PUT | Карточки, часы и история TT сохраняются. Повторы с той же версией безопасны |
| Факт | TT GET /{externalId}/facts отдаёт абсолютные actualHours и WorkItem.version. PS принимает более свежую редакцию, включая уменьшение часов после коррекции | Полный одностраничный снимок позволяет пометить отсутствующий факт. Сбой, дубликаты и неполные страницы не считаются удалением |
| Событие | TT публикует eventId/eventType/aggregateId/occurredAt/actor/payload. TimeLogged содержит добавленное время, не абсолютную сумму и не sourceRevision | Не совпадает с нашим абсолютным TaskFacts-контрактом. Нельзя суммировать событие повторно; требуется перечитать facts и применить монотонную версию |
| Удаление задачи | Привязанные карточки TT защищены от hard delete. Отзыв проекции имеет собственный признак | При исчезновении из полного снимка PS хранит последнее значение и помечает его отсутствующим. Более старая редакция его не восстанавливает. Историю хранит TT |

Контракт приёма PS — [130](130.api-contracts.md), схемы [140](140.event-schema.md).
Это контракт получателя, не обещание, что текущий Outbox TT уже выдаёт тот же wire.
Ответ TT по прямому REST принят. `TT_MAPPING_APPROVED=false` остаётся безопасным
значением конфигурации по умолчанию; для прямой публикации оператор задаёт true
после выдачи клиента и URL. Опрос факта включается отдельным параметром.
В `compose.demo.yaml` Planning читает факты через `GET /api/v1/planning/projects/{externalId}/facts` с `TT_FACTS_POLL=true`. При этом запасной приём `/api/v1/integrations/task-events` отвечает `409`, чтобы два канала не меняли один срез. Канал Inbox доступен в режиме без опроса.

Для QA `release-context` использует итерации с работами опубликованного проекта Task Tracker. Недоступный источник даёт `iterations: null` и `PARTIAL`. Если текущие проекции итерации ведут к одному RELEASE в выбранном плане, его `logicalItemId` возвращается в контексте. В остальных случаях возвращается `TT_RELEASE_MAPPING`.

## Reference Manager D-02/D-03

Приняты [ответ 04.11](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/issues/143#issuecomment-6632199921),
[перечень ролей и грейдов](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/issues/143#issuecomment-7115356391)
и [исправление неизменяемости code](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/issues/143#issuecomment-7126448504).
Согласны с перечнем первой версии и правилами пополнения из
[RM 160, раздел 5](../../reference-manager/documents/160.integration-plan.md).

- Владелец project_roles/grades — RM; изменения вносит reference-admin.
  PS читает employees, assignments, positions, org_units, absences, project_roles,
  grades по REST /v1, pageSize<=100, allowDeleted=true, общий readTime, nextPageToken.
- Ключ RM — числовой id; стабильный code ролей/грейдов неизменяем по BR-RM-18,
  ADR-027. В PS roleCode/gradeCode ссылаются на этот code. Название может меняться.
  Удалённые записи остаются в кэше для истории, но не предлагаются новым потребностям.
- PS не создаёт свои значения в реальном режиме: отсутствующее значение требует
  запроса администратору RM. Локальные учебные значения повторяют перечень RM.
- salaries/currencies не читаются. Денежная оценка использует явную ставку и валюту из Planning. Принятие реальных тарифов относится к D-07.
- Календарь, нормы, доступность и часовые ставки ведёт PS; RM не поставляет календарь
  и события. Обновление — каждые 15 минут (не реже часа). При 403/ошибке старый
  снимок сохраняется, но сразу получает STALE и запрещает новые назначения.
- profiles читаются отдельно: у /v1/profiles нет readTime. Возможен временной разрыв
  с кадровым snapshot; это не единая транзакция двух источников. Учётные записи не
  сопоставляются по ФИО; используется account_user_id/userId и стабильный HR id.
- `employees/{id}` — внутреннее строковое представление PS числового ключа RM,
  а не resource name, возвращаемое RM. Переименование не создаёт нового сотрудника.
- Нужен planning-service с reference-hr-reader в client roles reference-manager.
  Конфигурация уже есть у Infra, но старый том требует применения convergence.
  Пароли/секреты не размещаются в протоколах GitHub.

## QA D-09

PS отдаёт release-context 1.1.0: без planVersionId — ACTIVE, с явным ID — историческую
утверждённую версию. Мастер итераций — TT, PS предоставляет только подтверждённую
проекцию/ссылку. В отсутствие данных — null/PARTIAL, не выдуманная итерация.
Работающий API проверен в test_application; межкомандная приёмка требует ответа
QA в [#146](https://github.com/MEPhI-C22-501/arch-info-system-monorepo/issues/146).

## Reports D-05

Партии **schemaVersion 1.0.0, TTL 24 ч, ежедневная полная партия в 02:00
Europe/Moscow и внеочередная по сигналу; владелец расписания — Reports**.
Общий CronJob исполняет Infra. Формулировка совпадает с
[Reports 130, раздел 5](../../reports/docs/130.api-contracts.md) и
[Reports 020](../../reports/docs/020.system-context.md).

Экспорт — полный срез разрешённого portfolioId; project_ids его не сужает.
Включаются ACTIVE/APPROVED/SUPERSEDED планы неархивных проектов. DRAFT/ON_REVIEW,
ARCHIVED и данные архивных проектов в новую партию не входят. Исчезновение записи
закрывает текущее состояние DWH только после полной READY-партии; история остаётся.
Вложенные plan.data.demands/allocations дублируют отдельные строки и не суммируются.
Reports берёт текущий план ACTIVE, allocation без CANCELLED, availability CONFIRMED.
Без cost.read денежные поля отсутствуют, null при наличии права не равен нулю.
Повтор POST сохраняет batch/TTL; после EXPIRED нужен новый ключ. Idempotency-Key
хранится минимум 24 часа (в PS автоматического удаления request_results нет).

Reports 28.11 уже подтвердил живой API/ETL, counts, повторы и свежесть 0,8 с в #203.
Оставшиеся требования проверяются командой
`python planning-system/scripts/check-reports.py --compose-project planning-ci`.

Fixture создаётся только командой `python -m server.manage reports-fixture`
при APP_ENV=development и AUTH_MODE=demo, в отдельном портфеле
`10000000-0000-4000-8000-000000000147`. Команда возвращает counts, projectId и
expiredBatchId; повтор не очищает базу. `--advance` создаёт следующую ACTIVE-версию,
прежняя становится SUPERSEDED. Прочие портфели не изменяются.

Учебные токены: `demo-S-06` без стоимости и `demo-S-06-cost` с cost.read.
В OIDC они не принимаются. Истёкшая партия доступна по возвращённому expiredBatchId
и даёт 409 BATCH_EXPIRED без ожидания 24 часов; runtime TTL не сокращён, URL для
изменения произвольной партии не добавлен. Результат — reports-live-report.json.
S-06 и загрузка из реальных модулей настроены в общем Compose. Результат приёмки привязан к конкретному прогону Actions.
