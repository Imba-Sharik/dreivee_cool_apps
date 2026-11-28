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

До первого запуска направьте DNS домена на VPS, откройте TCP-порты 80 и 443 и заполните корневой `.env`. Вместо примеров подставьте свой домен и два независимо сгенерированных секрета. Затем выполните ту же команду запуска. Caddy обслуживает домен по HTTPS, включая WebSocket через `wss://`. Локальные настройки по умолчанию публикуют порты только на loopback.

```dotenv
BIND_ADDRESS=0.0.0.0
PUBLIC_HOST=drivee.example.org
SITE_ADDRESS=drivee.example.org
POSTGRES_PASSWORD=<случайный-пароль>
DJANGO_SECRET_KEY=<случайный-ключ>
```

## Материалы команды

[Архитектура и продуктовые приоритеты](docs/architecture.md) · [План работ](docs/mvp-backlog.md) · [Требования кейса](docs/drivee-case.md)
