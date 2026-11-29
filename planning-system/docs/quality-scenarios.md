# Сценарии качества Planning System

Состояние 30.11.2026. Это проверяемые реакции реализации, не замеры типовой нагрузки
и не приёмка общего стенда. Численные производительные SLO остаются в 075.

| Сценарий / стимул | Реакция | Измеримый признак / проверка |
| --- | --- | --- |
| Q-PS-01: RM возвращает 403, 429 или недоступен | Старый снимок не переписывается частично; при отказе STALE появляется сразу, новые назначения запрещены. После успешного чтения CURRENT | test_failed_refresh_immediately_marks_snapshot_stale_and_recovers: исходный снимок byte-equivalent, quality=STALE, refreshFailed=true; после восстановления CURRENT |
| Q-PS-02: новая ревизия HR старше или конфликтует с кэшем | Атомарный отказ, запрет отката данных и сохранность baseline | test_reference_manager: backward readTime/revision и immutable history; исходный SHA не меняется |
| Q-PS-03: повтор или устаревший абсолютный факт TT | Повтор не удваивает факт, меньшая версия не заменяет большую, tombstone сохраняет историю | test_application: sourceRevision, повтор синхронизации и события; проверка stored actualHours и isDeleted |
| Q-PS-04: прогноз без ETC/ставки/календаря | PARTIAL, missingInputs и null; неизвестность не заменяется 0 | test_application и test_export_integration: PARTIAL/COMPLETE, null vs отсутствие денежных полей |
| Q-PS-05: повтор POST/страницы, EXPIRED, новая версия плана | Одна неизменяемая партия, 409 BATCH_EXPIRED, текущие часы только ACTIVE; старая партия не меняется | check-reports.py: 24 строки/12 страниц исходной fixture, replay equality, оба cost scope, 6 часов потребности после новой версии |
| Q-PS-06: потеря файлового хранилища | Понятный 503, отсутствие пустого успешного ответа; метаданные/план не теряются | test_application: attachment storage errors; HTTP 503 и неизменяемость плана |
| Q-PS-07: конфликт редакций/две активации | If-Match/раунд/ресурсный snapshot отвергает устаревшую команду | test_application/test_scheduling: 412/409 и отсутствие частичного сохранения |
| Q-PS-08: отказ TT при публикации | PENDING с backoff, затем FAILED после 5 попыток; baseline не откатывается, mock receipt помечен | test_application worker retry, same idempotency key, неподтверждённый mapping запрещает реальную отправку |
| Q-PS-09: откат/повреждение БД | Восстановление в отдельную БД, совпадение fingerprints и сохранённый baseline trigger | check-restore.py: snapshots/audit/requests совпадают, UPDATE ACTIVE отвергнут PostgreSQL |
| Q-PS-10: legacy или чужая роль в валидном JWT | 403 независимо от realm role; неизвестная подпись/issuer/expiry — 401 | test_oidc_signature_issuer_audience_expiry: R-01/R-02/R-03, чужой клиент, истёкший/чужой JWT |

Одна команда: `python planning-system/scripts/verify.py`. Для контейнерных,
браузерных и восстановительных проверок добавляются явные параметры из development.
Пропуски видны как skipped с причиной, не считаются passed. Общие T-INT и Kafka
consumer не подтверждены этими локальными тестами; несовместимость TimeLogged
прямо записана в реестре. Фактические числа/commit/SHA — current-verification.json.
