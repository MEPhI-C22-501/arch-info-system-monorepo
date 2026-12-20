# Инфраструктура

Обзор: [vision.md](vision.md). Документы: [docs/README.md](docs/README.md).

Запуск локальной среды и проверки: [docs/runbooks/clean-environment.md](docs/runbooks/clean-environment.md).

Эталоны лежат в `examples/`. Они проверяют механизм и не заменяют серверы команд.

## Мониторинг

На учебной VM `212.193.187.29` Grafana слушает `127.0.0.1:3001`, Prometheus — `127.0.0.1:9090`. Подключение со своего компьютера идёт через SSH. В Grafana доступны [проверки доступности](http://127.0.0.1:3001/d/arch-systems) и [ответы Nginx](http://127.0.0.1:3001/d/arch-responses). Для входа используйте логин `admin` и отдельный секрет стенда. У Prometheus своей формы входа нет.

[Команда для туннеля, получение пароля, дашборды и диагностика](monitoring/README.md)
