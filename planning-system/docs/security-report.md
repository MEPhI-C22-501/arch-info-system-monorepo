# Проверка безопасности: актуальная и исторические редакции

**Исторический отчёт.** Сведения относятся к названной в отчёте ревизии и условиям прогона. Для текущей поставки см. [сверку 8333811](operations/audit.md).

На 30.11.2026 регрессии PostgreSQL и браузера подтверждают изоляцию двух
Reports scope, запрет legacy JWT-алиасов, защиту неизменяемого baseline и
сохранение HR-снимка при 403. Полный состав и пропуски:
[current-verification.json](../artifacts/current-verification.json).
У каждого файла SHA и происхождение перечислены в artifact-index.json;
разделы ниже описывают собственные исторические базы и не являются текущей
приёмкой общего realm/ACL. Keycloak проверяется отдельным CI job oidc.

# Фактическая локальная проверка безопасности

Текущая проверка: 07.11.2026, база main
`1a346249a166ee9a13a87c5476d19d73b3bb624b`. Доказательства этой редакции —
[review-tests.xml](../artifacts/review-tests.xml) и
[review-verification.json](../artifacts/review-verification.json).

| Кейс текущей редакции | Проверено | Граница |
| --- | --- | --- |
| Настоящий JWT | Keycloak 26.7.4: planner 200, без роли 403, demo token 401, тот же JWT после exp 401 | Локальный realm /planning, native Java 25 и SQLite PS; общий realm Infra не принят |
| Authorization Code + PKCE | Браузер перенаправлен в Keycloak с S256, после входа вернулся в workspace PS, переключение роли скрыто | Проверено через браузер Codex; полный check-app.mjs не выполнен из-за запрета запуска Chromium в окружении |
| Кадровые права | Rename не меняет ID/baseline; увольнение, удаление, блокировка и отсутствующий/просроченный real-кэш запрещают новые назначения | HTTP-fixtures RM; приёмка живого HR API ещё открыта |
| Консистентность ETL | Настоящий consumer Reports: cost.read, повторы, отказ второй страницы, отсутствие частичного checkpoint, EXPIRED, архив и перепланирование | Синтетические scopes, in-process HTTP и SQLite DWH |
| Защита API | Набор серверных регрессий JWT/RBAC/IDOR/origin/upload/idempotency пройден | Общие S3/Kafka/Ingress не проверялись |

Docker Desktop не удалось запустить: отсутствует исполняемый файл приложения.
Compose config валиден. Новый PostgreSQL-кластер не стартовал: окружение
отклонило создание shared memory; PostgreSQL-only trigger пропущен.
Restore/minikube/нагрузочные проверки текущей редакции не выполнялись.
Исторические PostgreSQL/browser/restore artifacts ниже не считаются новым прогоном.

## Исторический протокол от 18.10.2026

Обновлено 18.10.2026. Область: модуль Planning System текущей рабочей ветки на базе
main f5eb235, синтетический stand/тестовая БД. Это локальная регрессия, не полный
пентест общего стенда. Версии входов фиксирует document-audit.json; результаты
серверного прогона — [postgres-tests.xml](../artifacts/postgres-tests.xml),
браузерные проверки — [browser-report.json](../artifacts/browser-report.json).
Данные пользователей/секреты соседей не использовались.

| Кейс | Фактическая проверка | Результат / доказательство | Ограничение |
| --- | --- | --- | --- |
| XSS | Имя проекта со script сохраняется, вывод экранирован; browser window.xss не появляется | Автотест test_attachments_security_origin_and_no_injection и check-app.mjs | Все точки вывода и HTTP на общем ingress ещё требуют отдельного сканирования |
| CSRF/origin | PATCH с Origin attacker.invalid отклонён 403, объект не меняется | Серверный security-кейс | Cookie auth не используется; Keycloak redirect/PKCE на реальном сервере ещё не испытан |
| SQL injection | SQL-подобная строка в имени/goal/фильтре хранится/ищется как значение | Параметризованный SQLAlchemy, выборка не расширилась | Нагрузочный и полный fuzzing не выполнялся |
| JWT | Проверены RS256-подпись, issuer, audience, exp; неверный ключ и изменённые claims отклонены | test_oidc_signature_issuer_audience_expiry | JWKS заменён тестовым ключом; реальная ротация Keycloak остаётся T-INT-01 |
| RBAC/IDOR | R-05/R-06/сервисы не читают полный план; чужой ID 404, admin activation 403 | Параметризованные tests ролей и foreign_scope | Нужен реальный realm mapping и полный перебор матрицы 070 |
| Upload | Реальная TXT-загрузка/чтение; ровно 20 MiB приняты, +1 байт отклонён; поддельный PDF MIME отклонён 422; admin не читает | test_attachments_security_origin_and_no_injection | Полный набор MIME/вредоносных файлов и антивирус не испытывались |
| Baseline | Изменение APPROVED/ACTIVE запрещено API; PostgreSQL-триггер запрещает прямой UPDATE | test_postgres_baseline_trigger | Привилегии DB/service account общего стенда принимает Infra |
| Replay | Повтор команды/event не дублирует бизнес-эффект; конфликт payload отклонён | idempotency/event tests | Реальная Kafka/DLQ и окно replay ещё не приняты |
| Restore / RPO/RTO | Локальный pg_dump восстановлен в отдельную БД; сверены snapshots/audit/request_results и восстановленный триггер baseline | [restore-report.json](../artifacts/restore-report.json), 0 ошибок | RPO/RTO и резервирование БД/S3 общего стенда ещё не приняты |

Локальные исправления: обязательный If-Match при удалении вложения; повтор команды
повторно проверяет права/область; signed cursor связан с фильтрами и scope;
изменение ресурсных входов отменяет черновое согласование, активация сверяет snapshot;
CSP/nosniff/no-store и файлы с Content-Disposition attachment. Demo auth и local
storage запрещены вне development. В Git нет выданных runtime-секретов.

Открытые действия TECH-04: реальные Keycloak/S3/JWKS/Ingress; полный чек-лист 165,
включая масштабный IDOR-перебор, scanner, restore и повтор после
обнаруженных дефектов. Результат каждого — commit/image digest, среда, expected/
actual, логи, passed/failed/blocked. Отсутствующий сервис не переводится в passed.


Проверка 18.10: 26 тестов на PostgreSQL/Python 3.12 прошли без пропусков;
на Python 3.14/SQLite — 25 passed, один PostgreSQL-тест пропущен. Добавлены
регрессии обязательной схемы Bearer, нормализации issuer, безопасного ответа
400/422 на неверный JSON в четырёх ресурсных API и защитных заголовков при
отклонённом Origin. QA получает активную версию по умолчанию, но не DRAFT;
исторический запрос с planVersionId продолжает работать. Версия контракта 1.1.0.

Отдельный minikube-прогон проверяет seed, Bound PVC, данные и файл после
перезапуска API/PostgreSQL, а также Ingress. Это не проверка изоляции со стороны
чужого namespace и не замена общего checklist. Результаты —
[minikube-report.json](../artifacts/minikube-report.json).
