# Интеграция Django и Next.js

Django хранит состояние симуляции, оценивает доступные заказы, применяет команды водителя и формирует `log.csv`. Next.js показывает состояние и передаёт команды. Предлагаемые маршруты и конфигурация ниже рассчитаны на подключение после появления приложений.

## PostgreSQL

PostgreSQL — основная база данных Django. В ней хранятся состояние и позиция воспроизведения смены, фильтры водителя, действия со ставками и записи журнала. Django выгружает `log.csv` для выбранной сессии демо по формату кейса.

Исходные CSV остаются входными файлами симулятора. Django управляет таблицами через ORM и миграции. Next.js получает данные через REST и WebSocket.

## Redis

Redis используется как бэкенд слоя каналов Django Channels через `channels_redis`. Процессы Django публикуют обновления смены в группы, а подключённые клиенты получают их по WebSocket. При необходимости Redis также хранит краткоживущий кэш с TTL.

PostgreSQL хранит данные для восстановления состояния смены после переподключения и экспорта `log.csv`. Next.js получает обновления через Django.

## REST и генерация клиента

- Django REST Framework и `drf-spectacular` публикуют OpenAPI через `/api/schema/` и Swagger UI через `/api/docs/`. В OpenAPI описываются загрузка смены, управление воспроизведением, чтение состояния, команды и скачивание лога. У операций должны быть стабильные `operationId`.
- Kubb читает экспортированный `openapi.yaml` и генерирует типы TypeScript, HTTP-клиент и хуки TanStack Query. Экспорт схемы из Django и генерация клиента входят в один цикл обновления API. Схему можно экспортировать без запущенного сервера.

Из корня проекта при запущенном Compose экспортируй схему и сгенерируй клиент:

```sh
docker compose exec -T backend python -m django spectacular --validate --fail-on-warn > frontend/openapi.yaml
npm --prefix frontend ci
npm --prefix frontend run api:generate
```

В Windows PowerShell 5.1 экспортируй через `cmd /c "docker compose exec -T backend python -m django spectacular --validate --fail-on-warn > frontend/openapi.yaml"`, чтобы сохранить UTF-8.

Экспорт хранится в `frontend/openapi.yaml`. Kubb пишет типы, Axios-клиент и хуки TanStack Query в `frontend/src/shared/api/generated/`. Этот каталог генерируется локально. Рукописные адаптеры располагаются рядом в `src/shared/api/`. Корневой layout подключает `QueryClientProvider`.

## Потоковые интерфейсы в целевой архитектуре

- Django Channels принимает аудио с микрофона. После завершения реплики Django отправляет запись в Groq STT по HTTPS. Стандартные команды обрабатывает Django. Для сложной фразы Django передаёт финальный транскрипт и необходимый контекст выбранной модели через LiteLLM. Ключи провайдеров хранятся на стороне Django.
- Django проверяет и применяет команду. Fish Audio озвучивает динамические ответы. Частые подтверждения воспроизводятся из подготовленного аудио.
- Один WebSocket сессии передаёт события симулятора и аудио между Django и браузером. Kubb и TanStack Query обслуживают REST-операции. Фронтенд использует браузерные аудио-API и работает без Vercel AI SDK. Владение состоянием, восстановление соединения и временные метки описаны в [архитектуре MVP](architecture.md).

## Проверка Groq STT из Django

Фронтенд записывает реплику через MediaRecorder и после остановки отправляет файл в поле `audio` запроса `multipart/form-data` на `POST /api/voice/transcribe/`. Django принимает записи до 10 МиБ и возвращает `transcript`, `model` и `stt_latency_ms`. В браузере микрофон работает на HTTPS или localhost.

Добавь `GROQ_API_KEY` в корневой `.env`. Подготовь короткую запись на русском в WAV.

Из корня проекта выполни:

```sh
docker compose up -d --build --wait
docker compose cp command.wav backend:/tmp/command.wav
docker compose exec -T backend python -m django check_groq_stt /tmp/command.wav --output /tmp/groq-stt-result.json
docker compose cp backend:/tmp/groq-stt-result.json ./groq-stt-result.json
```

В JSON сохраняются модель Whisper Large V3 Turbo, финальный транскрипт и `stt_latency_ms` от начала HTTP-запроса до получения ответа, включая загрузку файла. [Протокол Groq STT](https://console.groq.com/docs/speech-to-text)

## Текстовый ответ голосового помощника

Для двух отдельных запросов сначала отправь аудио на `POST /api/voice/transcribe/` и сразу покажи возвращённый `transcript`. Затем отправь этот текст на `POST /api/voice/answer/` с `Content-Type: application/json` и телом `{"transcript":"Как настроение?"}`. Максимальная длина текста — 2000 символов.

Второй маршрут вызывает OpenAI с инструкциями из `system.md`. При успехе `answer` содержит текст для чата, `tts_text` содержит версию для озвучки, а `status` равен `ok`. При сбое OpenAI или некорректном ответе модели API возвращает `status: "partial"` и запасную фразу в `answer`.

Добавь `OPENAI_API_KEY` и `OPENAI_MODEL` в корневой `.env` и пересоздай контейнер Django. Используй модель, доступную проекту OpenAI. Инструкции хранятся в [system.md](../backend/voice/prompts/system.md) и читаются один раз на процесс. После изменения файла перезапусти Django.

`POST /api/voice/assistant/` принимает поле `audio` в `multipart/form-data` с теми же требованиями, что и `/api/voice/transcribe/`. Django передаёт транскрипт Groq и содержимое инструкций в отдельных полях запроса OpenAI. Данные конкретной смены пока отсутствуют, поэтому помощник сообщает об их отсутствии, если вопрос их требует.

Успешный ответ содержит `transcript`, `answer`, `tts_text`, `status: "ok"`, `model` (модель Groq) и `stt_latency_ms`. При сбое OpenAI ответ имеет HTTP 200 и `status: "partial"`. В нём сохраняется транскрипт и возвращается короткая фраза о недоступности помощника. При сбое Groq сохраняются HTTP-статусы маршрута распознавания.

После распознавания или ввода с клавиатуры фронтенд отправляет текст в `answer/`. В текстовом режиме Kubb получает JSON, а кнопка «Прослушать ответ» озвучивает его целиком. В голосовом режиме клиент запрашивает JSON и SSE через заголовок `Accept: application/json, text/event-stream`. Django может прислать событие `speech` с полем `text`, содержащим первую законченную фразу из `tts_text`. Браузер сразу передаёт её в `synthesize/`. Событие `answer` содержит окончательный ответ и снимок поездки. Остаток реплики синтезируется параллельно с воспроизведением первой фразы. Для команды Django сначала применяет действие и сохраняет результат, затем возвращает `answer`. При обрыве потока интерфейс снимает ожидание и показывает ошибку.

Для поэтапного вывода используй `POST /api/voice/assistant/stream/` с тем же полем `audio`. Отправь запрос через `fetch` и читай `response.body` как поток SSE (`text/event-stream`). Для запроса с файлом нужен POST. Фреймы событий разделены пустой строкой и могут приходить частями.

- `transcript` приходит первым. Поле `data` содержит JSON с `transcript`, `model` и `stt_latency_ms`. Покажи распознанную фразу сразу.
- `answer` приходит после OpenAI. Поле `data` содержит JSON с `answer` и `status` (`ok` или `partial`). При `ok` оно также содержит `tts_text` для озвучки. После этого поток закрывается.

Ошибки загрузки и Groq возвращаются как обычный HTTP-ответ с JSON до начала потока. При сбое OpenAI приходит событие `answer` со статусом `partial`.

## Озвучка ответа через Fish Audio

`POST /api/voice/synthesize/` принимает JSON `{"text":"Спасибо, всё хорошо!"}` с текстом до 1000 символов. Django переиспользует HTTPS-соединения с Fish Audio в пределах процесса, запрашивает режим `latency: low`, проверяет начало ответа и передаёт MP3 по мере синтеза с типом `audio/mpeg`. Браузер читает поток через `fetch` и передаёт байты в `MediaSource`. Если браузер не поддерживает MP3 в MediaSource, он воспроизводит загруженный файл. Закрытие голосового режима останавливает воспроизведение и отменяет активный запрос.

До начала передачи аудио ошибки приходят в JSON. Статус 503 означает отсутствие ключа, 502 — ошибку провайдера или пустой ответ. Если соединение обрывается после начала передачи, фронтенд показывает сообщение о недоступности озвучки.

Для локального Compose задай `FISH_AUDIO_API_KEY` в корневом `.env`. Production получает ключ из GitHub Actions Secrets. Значения по умолчанию для `FISH_AUDIO_MODEL`, `FISH_AUDIO_REFERENCE_ID` и `FISH_AUDIO_API_URL` заданы в Compose.

## Документация

### Команды демопоездки

Кнопки карты вызывают `POST /api/demo/command/`. Чат и голос передают в `POST /api/voice/answer/` текущую фразу, историю открытого чата и объект `demo` с UUID демосмены, ID запроса и ожидаемой версией. Оба маршрута используют один обработчик переходов. Ответ содержит снимок `state`. Вызовы `answer/` без `demo` сохраняют прежний контракт.

Django разбирает типовые команды локально. Для свободной фразы OpenAI получает контекст и именованные инструменты заказов, поездки и общения из [реестра](../backend/voice/driver_tools.py). Клиент применяет только актуальный снимок. PostgreSQL хранит состояние двух заказов, оценку и сообщения по UUID вкладки. При перезагрузке команда `resume` восстанавливает поездку и сбрасывает ссылку на обсуждавшийся заказ, черновик сообщения и ожидающее уточнение. История чата живёт в React.

### Ссылки

- [drf-spectacular](https://drf-spectacular.readthedocs.io/en/latest/readme.html)
- [Генерация клиента Kubb и хуков TanStack Query](https://next.kubb.dev/docs/5.x/how-to/recipes)
- [Распознавание речи Groq](https://console.groq.com/docs/speech-to-text)
- [LiteLLM](https://docs.litellm.ai/)
