# minikube

Для показа с моками пяти команд используйте
[отдельное демо `arch-demo`](../../k8s/demo/README.md):
`./infra/scripts/k8s-demo.sh up`. Оно выполняет bootstrap и проверки связей.

Для реальных модулей используйте [демо в Compose](demo.md). Базовые манифесты в [overlays/minikube](../../k8s/overlays/minikube/) описывают отдельную конфигурацию. Перед её запуском требуются kubectl, minikube, namespace `arch-infra`, секреты и образ MinIO в кластере. Скрипт `infra/scripts/minikube-up.sh` проверяет наличие инструментов и печатает подсказку.

NetworkPolicy для базы Keycloak объявлена. Стандартный CNI minikube может её не применять; для проверки политики нужен CNI с поддержкой NetworkPolicy, например Calico. Без этого политика остаётся записью, а не доказательством изоляции.

`minikube delete` удаляет кластер и не входит в обычный перезапуск. PVC при удалении pod сохраняются, пока не удалить PVC или кластер.

Ingress-хост `arch.local` — черновик. Его нужно добавить в `/etc/hosts` на IP minikube. Это не TLS общего стенда.
