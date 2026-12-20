# Мониторинг учебного стенда

## Как открыть без SSH

Откройте ссылку в браузере. Туннель и локальный запуск сервисов не нужны. После проверки сертификата браузер покажет окно входа HTTP Basic Auth. На обоих портах используйте логин `viewer` и один пароль. При первом переходе на другой порт браузер может запросить их повторно.

| Сервис | Адрес на VM | Что смотреть |
| --- | --- | --- |
| Grafana | [Доступность систем](https://212.193.187.29:8443/d/arch-systems) | Готовность API и интерфейсов, Keycloak, MinIO, время проверки |
| Grafana | [HTTP-ответы](https://212.193.187.29:8443/d/arch-responses) | Трафик через Nginx, коды ответа, доля ошибок, медиана и p95 |
| Prometheus | [Запросы](https://212.193.187.29:9443/query) · [Цели](https://212.193.187.29:9443/targets) · [Оповещения](https://212.193.187.29:9443/alerts) | Метрики, состояние опроса и сработавшие правила |

**Сертификат.** На обоих портах VM использует самоподписанный сертификат для IP `212.193.187.29`. Браузер покажет предупреждение. Перед вводом пароля откройте сведения о сертификате и сверьте отпечаток SHA-256. При несовпадении остановитесь и уточните у администратора, менялся ли сертификат.

```text
2D:C4:A1:E8:CC:83:71:01:52:40:8C:C1:C3:42:65:B1:7E:E6:5C:54:D5:0F:9B:88:DA:6A:D3:30:FF:7F:47:7F
```

**Пароль.** На компьютере, где настраивали стенд, он записан в локальном `infra/monitoring/secrets/README.md`. Каталог `secrets/` исключён из Git. В свежем клоне этого файла нет. Участники получают пароль у администратора стенда по закрытому каналу. Администратор может прочитать текущий пароль на VM.

```bash
ssh root@212.193.187.29 'cat /opt/arch-info/monitoring/secrets/monitoring_viewer_password'
```

Роль Grafana `Viewer` разрешает просматривать панели и выполнять запросы. Для Prometheus пароль проверяет Nginx. Владельцу пароля доступны все собираемые метрики. Учётные записи приложений из Keycloak здесь не используются. На чужом компьютере откройте приватное окно и закройте его по окончании работы, чтобы браузер забыл данные входа.

## Доступ администратора

Исходные порты Grafana и Prometheus на VM привязаны к `127.0.0.1`. Для администрирования Grafana с компьютера можно открыть SSH-туннель и оставить терминал открытым.

```bash
ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:3001:127.0.0.1:3001 \
  -L 127.0.0.1:9090:127.0.0.1:9090 \
  root@212.193.187.29
```

| Сервис | Адрес после подключения | Вход |
| --- | --- | --- |
| Grafana | [Панели](http://127.0.0.1:3001/) | Локальный `admin` и отдельный пароль Grafana |
| Prometheus | [Запросы](http://127.0.0.1:9090/query) | На внутреннем порту нет собственной авторизации |
| Blackbox Exporter | `http://blackbox:9115` в сети Compose | Порт на хосте не опубликован. Состояние видно в Prometheus Targets |

Администратор может получить начальный пароль Grafana во втором терминале.

```bash
ssh root@212.193.187.29 'cat /opt/arch-info/monitoring/secrets/grafana_password'
```

Если пароль изменили через Grafana, начальный секрет не сбросит его при перезапуске. Если локальный порт занят, замените первое число после `127.0.0.1:` в соответствующем аргументе `-L` и используйте новый порт в браузере. Для завершения туннеля нажмите Ctrl+C.

## Что показывают панели доступности

Каждые 30 секунд Prometheus через Blackbox Exporter проверяет HTTP-ответы пяти API, пяти интерфейсов, Keycloak и MinIO внутри сети Docker. Успехом считается код 200. Эти пробы показывают доступность и время проверки независимо от активности пользователей.

- В [prometheus.yml](prometheus.yml) перечислены адреса и метки `system` и `endpoint`.
- В [alerts.yml](alerts.yml) заданы правила недоступности, ошибки опроса и медленного ответа. Внешняя доставка уведомлений не настроена.
- [Дашборд](dashboards/systems.json) и источник данных загружаются из [provisioning](provisioning/).

Для быстрой проверки откройте Prometheus и выполните `sum(system:probe_ok)`. При доступности всех двенадцати точек получится 12. Запрос `system:probe_ok == 0` покажет проблемные адреса.

## Что показывают HTTP-ответы

На VM подключён дополнительный сборщик ответов Nginx. На [дашборде HTTP-ответов](https://212.193.187.29:8443/d/arch-responses) выберите систему в фильтре. Здесь видны запросы в секунду, коды ответов, доля ошибок 5xx и время запроса. Время включает обмен с клиентом. p95 — граница, в которую укладываются примерно 95% запросов за пять минут.

Сюда попадают интерфейсы, API и вход через шлюз. Прямые обращения между контейнерами минуют этот шлюз. Отказы 401 на защищённых маршрутах без токена ожидаемы. При отсутствии запросов график времени может быть пустым, а проверка доступности всё равно выполняется. Счётчики накопленных ответов начинаются заново при перезапуске сборщика.

Для просмотра ответов в Prometheus выполните `sum by (system, code) (arch_http_requests_total)`. На VM конфигурация `compose.responses.yaml` подключается через `COMPOSE_FILE`. При локальном запуске одного базового Compose доступен только набор метрик доступности.

## Как устроен прямой доступ на VM

В каталоге `/opt/arch-info/monitoring` служба `monitoring-gateway` принимает HTTPS на портах 8443 и 9443 и отправляет запросы в `grafana:3000` и `prometheus:9090`. Шлюз и сборщик ответов включаются отдельно. На стенде в файле `.env` заданы следующие параметры.

```dotenv
APP_EDGE_NETWORK=arch-info-stand_edge
HTTP_METRICS_DIR=/opt/arch-info/http/assets/metrics
MONITORING_TLS_DIR=/opt/arch-info/keycloak-admin/tls
COMPOSE_FILE=compose.yaml:compose.responses.yaml:compose.public.yaml
```

Для повторной настройки нужны файлы `cert.pem`, `key.pem` и `secrets/monitoring.htpasswd`. При первом запуске создайте в Grafana пользователя `viewer` с ролью Viewer. Пароль храните на VM в `secrets/monitoring_viewer_password` с правами `0600`. При смене пароля обновите его в Grafana и в файле, затем пересоздайте хеш Nginx по командам ниже. Группа контейнера с GID 101 должна читать хеш и ключ. Обновляйте локальные копии пароля по закрытому каналу.

```bash
cd /opt/arch-info/monitoring
umask 077
hash=$(openssl passwd -6 -stdin <secrets/monitoring_viewer_password) &&
  printf 'viewer:%s\n' "$hash" >secrets/monitoring.htpasswd
chown root:101 secrets/monitoring.htpasswd
chmod 640 secrets/monitoring.htpasswd
docker compose config --quiet
docker compose up -d --no-deps --force-recreate monitoring-gateway
docker compose exec -T monitoring-gateway nginx -t
```

После замены сертификата обновите отпечаток в инструкции и пересоздайте контейнер шлюза. Для отключения внешнего входа выполните `docker compose stop monitoring-gateway`. Сбор метрик продолжится.

## Диагностика на VM

```bash
cd /opt/arch-info/monitoring
docker compose ps
docker compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose logs --tail 50 prometheus blackbox grafana http-responses monitoring-gateway
```

Если Grafana открывается, но нет данных, сначала проверьте Prometheus Targets и подключение Blackbox к сети `arch-info-stand_edge`. На VM имя сети задаёт `APP_EDGE_NETWORK` в локальном файле `.env`.

## Локальный запуск

Сначала запустите [пять приложений](../docs/runbooks/demo.md). Из корня репозитория выполните

```bash
cd infra/monitoring
install -d -m 700 secrets
if [ ! -e secrets/grafana_password ]; then
  (umask 077; openssl rand -hex 24 >secrets/grafana_password)
  chmod 444 secrets/grafana_password
fi
docker compose up -d
```

Каталог секретов доступен только владельцу. Файл внутри должен читаться пользователем Grafana в контейнере. Для локального запуска используется сеть `arch-info-demo_edge`. Откройте [Grafana](http://127.0.0.1:3001/) под логином `admin` или [Prometheus](http://127.0.0.1:9090/query). По умолчанию локальный пароль лежит в `infra/monitoring/secrets/grafana_password`.
