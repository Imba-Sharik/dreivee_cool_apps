# Drivee Copilot

Для запуска установите Docker Engine с плагином Compose v2 или Docker Desktop с Linux-контейнерами. Из корня проекта выполните:

```sh
docker compose up -d --build --wait
```

Откройте [стартовую страницу](http://localhost/) и [проверку API](http://localhost/api/health/). API отвечает `{"status":"ok"}`, когда Django может выполнить запрос в PostgreSQL и подключиться к Redis. Сокет `ws://localhost/ws/health/` отправляет то же сообщение и закрывается. Это стартовый стенд для разработки функций симулятора.

- `docker compose ps` показывает состояние сервисов, `docker compose logs -f backend caddy` — журнал бэкенда и прокси.
- `docker compose down` останавливает стенд. База, загрузки и сертификаты Caddy остаются в именованных томах.
- Для другого локального порта укажите `HTTP_PORT=8080` в корневом `.env` и откройте `http://localhost:8080`.

## Развёртывание на VPS

Production использует [drive-assist.ru](https://drive-assist.ru) для интерфейса и [api.drive-assist.ru](https://api.drive-assist.ru/api/health/) для REST и WebSocket. GitHub Actions публикует проверенные образы в GHCR и запускает деплой по SSH после успешных проверок `master`. Первый запуск, секреты, TLS и диагностика описаны в [инструкции по VPS](docs/production-deploy.md).

## Материалы команды

[Архитектура и продуктовые приоритеты](docs/architecture.md) · [План работ](docs/mvp-backlog.md) · [Требования кейса](docs/drivee-case.md)
