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

В каталоге Django экспортируй схему командой `python manage.py spectacular --file openapi.yaml --validate`. Для конфигурации ниже положи экспорт рядом с `kubb.config.ts` в каталоге фронтенда.

```sh
npm install -D kubb @kubb/plugin-ts @kubb/plugin-axios @kubb/plugin-react-query
npm install axios @tanstack/react-query
```

```ts
import { defineConfig } from 'kubb/config'
import { pluginAxios } from '@kubb/plugin-axios'
import { pluginReactQuery } from '@kubb/plugin-react-query'
import { pluginTs } from '@kubb/plugin-ts'

export default defineConfig({
  input: './openapi.yaml',
  output: { path: './src/shared/api/generated', clean: true },
  plugins: [pluginTs(), pluginAxios(), pluginReactQuery({ hooks: true })],
})
```

Добавь скрипт `"api:generate": "kubb generate"` в `package.json` и запускай `npm run api:generate` после обновления схемы. Хуки используют `QueryClientProvider` в Next.js. При генерации Kubb очищает только `src/shared/api/generated/`. Рукописные адаптеры располагаются рядом в `src/shared/api/`.

## Потоковые интерфейсы

- Django Channels принимает поток с микрофона и отправляет его в xAI STT по серверному WebSocket. Стандартные команды обрабатывает Django. Для сложной фразы Django вызывает внутренний серверный маршрут Next.js, который извлекает намерение из текста через Vercel AI SDK и `@ai-sdk/openai`.
- Django проверяет и применяет команду. Fish Audio озвучивает динамические ответы. Частые подтверждения воспроизводятся из подготовленного аудио.
- Один WebSocket сессии передаёт события симулятора и аудио между Django и браузером. Kubb обслуживает REST-операции. Владение состоянием, восстановление соединения и временные метки описаны в [архитектуре MVP](architecture.md).

## Документация

- [drf-spectacular](https://drf-spectacular.readthedocs.io/en/latest/readme.html)
- [Генерация клиента Kubb и хуков TanStack Query](https://next.kubb.dev/docs/5.x/how-to/recipes)
- [Транспорт Vercel AI SDK](https://ai-sdk.dev/docs/ai-sdk-ui/transport)
- [Распознавание речи xAI](https://docs.x.ai/developers/model-capabilities/audio/speech-to-text)
- [Провайдер OpenAI для Vercel AI SDK](https://ai-sdk.dev/providers/ai-sdk-providers/openai)
