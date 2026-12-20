# Keycloak

Готовый Keycloak, без своего auth-сервиса. Желаемое состояние realm — [realm/desired.json](realm/desired.json). Его применяет [`keycloak_converge.py`](../scripts/keycloak_converge.py): существующие пользователи не удаляются и не получают новый пароль.

Браузерный issuer локального стенда: `http://localhost:8081/realms/arch-info-system`. Из контейнера JWKS читается по `http://keycloak:8080/.../certs`. Общий TLS-адрес не задан.

Служебный клиент `reference-manager-provisioner` имеет роли `manage-users`, `view-users`, `query-users`, `view-realm` и не является администратором сервера.

Составная роль realm `superadmin` даёт пользовательские и административные права во всех пяти приложениях, включая просмотр стоимости в Reports. В Planning переключатель полномочий открывает шесть режимов. Роль `global-scope` действует только вместе с `SUPERADMIN` и распространяет доступ на все портфели, проекты и сотрудников, включая новые.

Назначение и отзыв выполняются вручную в Keycloak через Users → Role mapping. Синхронизация создаёт определение роли без назначения пользователям. В состав не входят права служебных клиентов и управления Keycloak.
