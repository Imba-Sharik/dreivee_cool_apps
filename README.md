# Drive Assistant

Для запуска установите Docker Engine с плагином Compose v2 или Docker Desktop с Linux-контейнерами. Из корня проекта выполните:

```sh
docker compose up -d --build --wait
```

Откройте [стартовую страницу](http://localhost/) и [проверку API](http://localhost/api/health/). API отвечает `{"status":"ok"}`, когда Django может выполнить запрос в PostgreSQL и подключиться к Redis. Сокет `ws://localhost/ws/health/` отправляет то же сообщение и закрывается. Это стартовый стенд для разработки функций симулятора.

- `docker compose ps` показывает состояние сервисов, `docker compose logs -f backend caddy` — журнал бэкенда и прокси.
- `docker compose down` останавливает стенд. База, загрузки и сертификаты Caddy остаются в именованных томах.
- Для другого локального порта укажите `HTTP_PORT=8080` в корневом `.env` и откройте `http://localhost:8080`.

## Локальная разработка фронтенда

На работающем стенде запустите отдельный Next.js в режиме разработки из корня проекта:

```sh
docker compose --profile dev up -d --build --renew-anon-volumes frontend-dev
```

Откройте [фронтенд в режиме разработки](http://localhost:3000/). Исходники берутся из рабочей ветки, правки страницы подхватываются автоматически. Запросы к `/api/` проксируются в Django. Зависимости и кэш Next.js находятся внутри Docker. После изменения зависимостей повторите команду. Остановить только dev-сервер можно командой `docker compose stop frontend-dev`.

## Развёртывание на VPS

До первого запуска направьте DNS домена на VPS, откройте TCP-порты 80 и 443 и заполните корневой `.env`. Для PostgreSQL и Django подставьте два независимо сгенерированных секрета. Затем выполните ту же команду запуска. Caddy обслуживает домен по HTTPS, включая WebSocket через `wss://`. Локальные настройки по умолчанию публикуют порты только на loopback.

```dotenv
BIND_ADDRESS=0.0.0.0
PUBLIC_HOST=drive-assist.ru
SITE_ADDRESS=drive-assist.ru
POSTGRES_PASSWORD=<случайный-пароль>
DJANGO_SECRET_KEY=<случайный-ключ>
```

## Материалы команды

[Архитектура и продуктовые приоритеты](docs/architecture.md) · [План работ](docs/mvp-backlog.md) · [Требования кейса](docs/drivee-case.md)
