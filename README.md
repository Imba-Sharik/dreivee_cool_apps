# Drive Assistant

## Локальное демо с Vosk

Установите Docker Desktop с Linux-контейнерами или Docker Engine с Compose v2. На Windows запускайте команды из Git Bash. После клонирования ветки `backend` выполните из корня проекта:

```bash
bash scripts/start-wake-demo.sh
```

Скрипт загружает кастомную модель из [GitHub Release](https://github.com/NocarDvanSiegfried/dreivee_cool_apps/releases/tag/wake-model-v1), сверяет SHA-256, создаёт локальный секрет и запускает контейнеры. Для приватного репозитория используется HTTPS-авторизация Git. Если вы клонировали по SSH, настройте HTTPS-аутентификацию для GitHub или передайте `GH_TOKEN` с правом Contents read. Модель и секрет сохраняются локально в `.local-logs/wake-demo/`. При следующих запусках модель берётся из кэша.

Откройте [карту заказов](http://localhost/) и разрешите доступ к микрофону. Для локального запуска должны быть доступны порты 80, 443 и 8000. Остановить демо можно командой `docker compose down --remove-orphans`.

## Локальное демо без Vosk

Для запуска установите Docker Engine с плагином Compose v2 или Docker Desktop с Linux-контейнерами. Из корня проекта выполните:

```sh
docker compose up -d --build --wait
```

Откройте [стартовую страницу](http://localhost/) и [проверку API](http://localhost/api/health/). API отвечает `{"status":"ok"}`, когда Django может выполнить запрос в PostgreSQL и подключиться к Redis. Сокет `ws://localhost/ws/health/` отправляет то же сообщение и закрывается. Это стартовый стенд для разработки функций симулятора.

При запуске контейнер Django автоматически применяет миграции, включая таблицу предпочтений водителя. Чтобы проверить перенос условий, скажите «В область не беру», нажмите «Начать заново» и откройте смену в том же браузере. Для распознавания речи и динамической озвучки задайте `GROQ_API_KEY` и `FISH_AUDIO_API_KEY` в корневом `.env`.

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

Production использует [drive-assist.ru](https://drive-assist.ru) для интерфейса и [api.drive-assist.ru](https://api.drive-assist.ru/api/health/) для REST и WebSocket. GitHub Actions публикует проверенные образы в GHCR и запускает деплой по SSH после успешных проверок `master`. Первый запуск, секреты, TLS и диагностика описаны в [инструкции по VPS](docs/production-deploy.md).

## Материалы команды

[Архитектура и продуктовые приоритеты](docs/architecture.md) · [План работ](docs/mvp-backlog.md) · [Требования кейса](docs/drivee-case.md)
