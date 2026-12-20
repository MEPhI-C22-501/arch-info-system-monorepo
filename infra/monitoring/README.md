# Мониторинг учебного стенда

Grafana и Prometheus работают на VM `212.193.187.29`. Оба порта привязаны к `127.0.0.1` на сервере. Для работы со своего компьютера откройте SSH-туннель и оставьте терминал открытым.

```bash
ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:3001:127.0.0.1:3001 \
  -L 127.0.0.1:9090:127.0.0.1:9090 \
  root@212.193.187.29
```

| Сервис | Адрес в браузере после подключения | Вход |
| --- | --- | --- |
| Grafana | [Доступность систем](http://127.0.0.1:3001/d/arch-systems) | Локальная учётная запись `admin`. Пароль хранится на VM |
| Prometheus | [Запросы](http://127.0.0.1:9090/graph), [цели](http://127.0.0.1:9090/targets), [правила](http://127.0.0.1:9090/alerts) | Отдельного логина и пароля нет. Доступ извне требует туннеля |
| Blackbox Exporter | `http://blackbox:9115` в сети Compose | Внутренний сервис без публикации порта на хосте. Состояние видно в Prometheus Targets |

Администратор стенда может получить пароль Grafana во втором терминале на своём компьютере.

```bash
ssh root@212.193.187.29 'cat /opt/arch-info/monitoring/secrets/grafana_password'
```

SSH запрашивает учётные данные VM. В форму Grafana вводите пароль из файла. Демонстрационные пользователи Keycloak для этого входа не используются. Секреты не помещайте в Git, скриншоты или общий чат. Если пароль изменили через Grafana, начальный секрет не сбросит его при перезапуске.

Если локальный порт занят, замените первое число после `127.0.0.1:` в соответствующем аргументе `-L` и используйте новый порт в браузере. Для завершения туннеля нажмите Ctrl+C.

## Что показывают панели доступности

Каждые 30 секунд Prometheus через Blackbox Exporter проверяет HTTP-ответы пяти API, пяти интерфейсов, Keycloak и MinIO внутри сети Docker. Успехом считается код 200. Эти пробы показывают доступность и время проверки независимо от активности пользователей.

- В [prometheus.yml](prometheus.yml) перечислены адреса и метки `system` и `endpoint`.
- В [alerts.yml](alerts.yml) заданы правила недоступности, ошибки опроса и медленного ответа. Внешняя доставка уведомлений не настроена.
- [Дашборд](dashboards/systems.json) и источник данных загружаются из [provisioning](provisioning/).

Для быстрой проверки откройте Prometheus и выполните `sum(system:probe_ok)`. При доступности всех двенадцати точек получится 12. Запрос `system:probe_ok == 0` покажет проблемные адреса.

## Диагностика на VM

```bash
cd /opt/arch-info/monitoring
docker compose ps
docker compose exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
docker compose logs --tail 50 prometheus blackbox grafana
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

Каталог секретов доступен только владельцу. Файл внутри должен читаться пользователем Grafana в контейнере. Для локального запуска используется сеть `arch-info-demo_edge`, адреса браузера из таблицы доступны без туннеля. По умолчанию локальный пароль лежит в `infra/monitoring/secrets/grafana_password`.
