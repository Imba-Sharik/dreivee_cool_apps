# Drivee Wake Word 0.1.0

Архив содержит готовый образ Linux x86_64, адаптированную модель Vosk, конфигурацию Compose, пример для Caddy и исходники. Контейнер распознаёт фразу локально. Для установки нужны Docker Engine и Docker Compose. Домен, TLS и мониторинг настраиваются на VPS.

## Запуск

Из каталога распакованного релиза:

```bash
sha256sum -c SHA256SUMS
docker load -i drivee-wake-word-0.1.0.tar.gz
cp .env.example .env
chmod 600 .env
```

Заполните `WAKE_JWT_SECRET` случайным секретом длиной от 32 байт и `WAKE_ORIGINS` точными Origin браузера через запятую. Укажите схему и порт, если он нестандартный. Секрет можно сгенерировать командой `openssl rand -hex 32`.

```bash
docker compose up -d --wait
curl -fsS http://127.0.0.1:8000/health
curl -fsS http://127.0.0.1:8000/ready
```

Пример `Caddyfile` проксирует HTTP и WebSocket к локальному порту. Замените домен, добавьте блок в существующую конфигурацию Caddy и проверьте её перед перезагрузкой. Для мониторинга используйте `/health` и `/ready`. После подключения TLS проверьте оба маршрута через HTTPS. Для остановки используйте `docker compose down`. Для отката разверните предыдущий архив со своим образом и моделью, сохранив параметры среды.

## WebSocket

- Подключение к `/ws/wake/v1` из разрешённого Origin.
- Первое текстовое сообщение в течение 5 секунд содержит `{"type":"auth","token":"…"}`. После него сервер отправляет `ready`.
- `speech.start` с каноническим UUID в `segment_id`, затем бинарные фреймы PCM16 LE, моно, 16 кГц, по 20–100 мс. Максимум 4 секунды аудио на сегмент.
- `speech.end` с тем же UUID возвращает `wake.detected` или `wake.not_detected`. `speech.cancel` возвращает `speech.cancelled`. `ping` возвращает `pong`.
- JWT подписывается HS256. Нужны `iss=drive-assist`, `aud=drivee-wake-word`, `sub`, `iat`, `exp`, `jti`. Срок действия до 300 секунд. На каждое подключение нужен свежий токен. Один процесс обслуживает до четырёх подключений, с одной активной сессией на `sub`. Кэш использованных токенов хранится в процессе. Для нескольких реплик нужен общий механизм ограничения и защиты от повторов.

Основной Django в текущем демо работает без настроенного API-входа пользователей. Для подключения браузера нужен доверенный серверный издатель JWT с аутентификацией пользователя. Источник токенов и клиентский VAD относятся к интеграции с основным приложением. Секрет передаётся только доверенному серверу.

## Проверочный запрос

На VPS с запущенным Compose можно выдать одноразовый токен для диагностики и проверить сервис отдельным контейнером с этим же образом. Пример использует Bash и WAV с моно PCM16 16 кГц длительностью до 4 секунд.

```bash
export WAKE_TOKEN="$(docker compose exec -T wake python scripts/mint_local_token.py)"
wake_container="$(docker compose ps -q wake)"
docker run --rm --network "container:$wake_container" \
  -e WAKE_TOKEN -v "$PWD/check.wav:/check.wav:ro" drivee-wake-word:0.1.0 \
  python scripts/smoke_ws.py --url ws://127.0.0.1:8000/ws/wake/v1 \
  --origin https://drive-assist.ru --wav /check.wav --expect wake.detected
unset WAKE_TOKEN
```

Для контрольного WAV используйте `--expect wake.not_detected`. Для проверки внешнего маршрута запускайте клиент без `--network container:…` и указывайте публичный WSS URL.
