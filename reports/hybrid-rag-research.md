# Hybrid RAG для Drive Assistant — техническое исследование

Дата аудита: 1 декабря 2026. Это исследование не меняло backend, миграции, зависимости, Compose, Redis или frontend.

## 1. Исходное состояние

- Ветка: `datascients`; до начала работы и после неё tracked-изменений нет.
- Backend — модульный Django-монолит (`backend/voice`), PostgreSQL 17, Redis 7.4, ASGI/Channels, OpenAI SDK 2.x.
- Работающий Compose: `frontend`, `backend`, `postgres`, `redis`, `caddy` healthy.
- PostgreSQL: 408 MB; наиболее крупные таблицы — `drivee_data.smart_notifications` (165 MB), `orders` (159 MB), `bids` (67 MB). В `pg_extension` есть только `plpgsql`; **pgvector не установлен**.
- Redis: около 1.0 MB `used_memory`, ключей в DB 0; ключей `rag:*` нет. `maxmemory=0`, `noeviction`. Эти настройки не менять.
- `.env` содержит OpenAI key и model (значения не читались/не выводились). Ключ использован только для малого согласованного benchmark ниже.

## 2. Уже реализовано и пригодно к повторному использованию

| Компонент | Состояние | Повторное использование |
| --- | --- | --- |
| `voice.models.Event` | PostgreSQL-модель событий: источник, URL, время, координаты, статус, вместимость; unique `(source, source_event_id)` и индекс `(status, ends_at)` | Базовая постоянная таблица афиши, source-of-truth |
| `import_events` | Атомарный JSON import, validate и `update_or_create` | Основа incremental upsert после нормализации внешнего источника |
| `agenda.py` | SQL-отбор событий, заканчивающихся в ближайший час; безопасный fallback без LLM | Fast Path актуальной афиши |
| `history.py` | Узкие SQL-запросы, лимиты ответа, счётчик запросов; один bounded worker для Parquet/SQLite (`FEED_SLOTS=4`) | Историческая персонализация без загрузки данных в RAM |
| `harness.py` | Ограниченный ReAct: максимум два read-only observation, валидация одного tool call | RAG-ответ после retrieval, не новый агент |
| `driver_tools.py` | Строгие схемы и серверная проверка действий | Исполнение команд только через текущие transitions |
| `DemoRide.state` | JSON-снимок демосмены с revision | Критический краткий контекст до появления выделенной модели сессии |
| Channels/Redis | Redis только как channel layer | Канал уведомления/invalidation, не база RAG |

Отсутствуют: embeddings, pgvector, FTS/`tsvector`, RAG cache, фоновые задания/очередь, server-side память диалога смены. История чата передаётся клиентом; она не должна становиться источником критического контекста.

Ограничения: event-импорт принимает полное состояние, но не хранит content hash/время успешного fetch; `Event` не содержит текст документа/версию embeddings. В `history.py` есть отдельный SQLite row-group index для Parquet — не дублировать его Redis-кэшем.

## 3. Фактические эксперименты

### 3.1 Существующий low-RAM benchmark истории

Это не RAG benchmark. Он уже есть в `data/experiments` и воспроизводимо читает Parquet в один поток.

| Метрика, 160 чтений | Variant B: selective Parquet | Variant C: SQLite row-group index |
| --- | ---: | ---: |
| Wall time | 43.722 s | 9.413 s |
| CPU | 37.703 s | 8.422 s |
| Read I/O | 1.489 GB | 0.476 GB |
| Peak RSS | 83.2 MB | 72.8 MB |
| Открытых файлов | 21 | 5 |

Размер SQLite индекса: 18.19 MB (2.94% от 619.10 MB Parquet); построение 5.164 s, peak RSS 50.8 MB. Вывод: для истории использовать существующий ограниченный reader и индекс; не переносить набор в Redis.

### 3.2 Изолированный OpenAI embedding benchmark

Набор: 30 коротких русскоязычных документов и 15 размеченных водительских запросов (события, спрос, заработок, ограничения, команды). Косинусный exact-search выполнен в процессе Python; PostgreSQL/Redis/repository не записывались. Это directional benchmark, не статистически достаточная production-оценка.

| `text-embedding-3-small` | 256 | 512 | 1536 |
| --- | ---: | ---: | ---: |
| Recall@3 | 0.8333 | **0.9667** | 0.9000 |
| Precision@3 | 0.2889 | **0.3333** | 0.3111 |
| MRR | 0.7783 | 0.7778 | **0.8500** |
| nDCG@3 | 0.7583 | 0.8091 | **0.8337** |
| bytes/vector (float32) | 1,024 | 2,048 | 6,144 |
| 30 document vectors | 30,720 B | 61,440 B | 184,320 B |
| exact-search p50 / p95 | 0.296 / 0.506 ms | 0.598 / 1.703 ms | 3.355 / 4.795 ms |
| docs API / queries API | 3782 / 2065 ms | 2561 / 2895 ms | 2940 / 2866 ms |

На вариант было два API-вызова (батч документов и батч запросов), всего шесть, 1,259 input tokens на размерность. API latency включает сеть/очередь, не сравнивает ANN. Предварительный выбор — **512 dimensions**: лучшая полнота и в 3 раза меньше места, чем 1536. Повторить на ≥100 реальных документов и ≥50 размеченных запросах до закрепления порогов.

Стоимость embedding по опубликованной ставке OpenAI для `text-embedding-3-small` — $0.02 / 1M tokens: текущий тест порядка $0.000076. Для оценки: 10,000 документов × 300 tokens = 3M tokens ≈ $0.06 разово; 1,000 cache-miss запросов × 20 tokens ≈ $0.0004. Проверять актуальную цену перед запуском.

Не измерено честно: pgvector HNSW/IVFFlat latency/recall/index-size, Redis hit rate/RAM и PostgreSQL FTS latency — расширение/схема ещё не согласованы, а реализацию нельзя интегрировать до решения команды.

## 4. Сравнение retrieval и рекомендация

| Подход | Когда использовать | RAM/disk | Решение |
| --- | --- | --- | --- |
| SQL + btree | Время, статус, район, координаты, цены, текущая смена | Минимум | Основной Fast Path |
| PostgreSQL FTS (GIN, `tsvector`) | Точное русское keyword-поиск по title/venue/описанию | Диск на индекс, без внешнего сервера | Добавить первым для текстовых Event/knowledge docs |
| Embedding exact scan | Малый corpus (сотни/низкие тысячи), редкий semantic fallback | 2 KB/doc при 512, но CPU линейный | Допустим сначала только после schema benchmark |
| pgvector `vector(512)` | Corpus растёт; требуется semantic retrieval в PostgreSQL | 2 KB/vector + table/index | Отложить до измерения; не требуется сейчас |
| pgvector `halfvec(512)` | Подтверждённый large corpus и сохранение качества | около 1 KB/vector, отдельный recall test | Вторая оптимизация, не стартовый выбор |
| HNSW / IVFFlat | ANN для достаточного объёма векторов | HNSW быстрее/больше RAM и build cost; IVFFlat легче, требует tuning | Не внедрять преждевременно |
| Binary quantization | Большой corpus с re-ranking точными векторами | Сокращает candidate index | Не нужна для MVP |
| Redis vector index | Не нужен | Дублирует PostgreSQL и расходует RAM | Запрещён архитектурой этого решения |

`pgvector` поддерживает exact/approximate search, `vector`, `halfvec`, binary/sparse vectors и HNSW/IVFFlat, но требует отдельной установки расширения; стандартный `postgres:17-alpine` проекта её не содержит. Документация PostgreSQL FTS предусматривает лексемы, ranking, dictionaries и индексы; для русских форм требуется отдельно проверить доступную text-search configuration/stemming на целевом image.

## 5. Redis и PostgreSQL

PostgreSQL остаётся единственным постоянным источником: `Event`, документы, их hash/version, embedding, контекст смены, import run и audit. Redis — только ускоритель в изолированном namespace `drivee:rag:`.

| Redis key | Назначение | TTL / ограничение |
| --- | --- | --- |
| `drivee:rag:embedding:{sha256}` | результат embedding неизменённого normalized text | 7 d; значение JSON/bytes, приложение ограничивает max key count/bytes |
| `drivee:rag:retrieval:{context_hash}:{query_hash}` | top-K IDs и scores, не документы | события 30–120 s; статические docs 10 min |
| `drivee:rag:lock:{key}` | singleflight `SET key token NX PX` | 5–15 s; owner delete only if token matches |
| `drivee:rag:version:{source}` | версия набора для ключа retrieval | обновляется после PostgreSQL commit |

Cache-aside: read Redis → miss acquires short token lock → reread → PostgreSQL/retrieval → cache with TTL+jitter → release; waiters short-poll один раз и затем fall back to DB. Never cache an action result that changes ride state. После transaction commit import повышает source version и удаляет известные short-lived keys/публикует invalidation; TTL — страховка, не механизм истины. Отдельно измерить hit-rate, p50/p95 и `MEMORY USAGE`; если hit-rate <30% или p95 не улучшается, кэш не включать.

## 6. Контекст всей смены

```mermaid
flowchart LR
  Driver --> Router
  Router --> Fast[Fast Path: state + SQL + rules]
  Router --> RAG[RAG Path: bounded context + hybrid retrieval]
  Router --> Research[Research Path: scheduled external refresh only]
  Fast --> PG[(PostgreSQL)]
  RAG --> PG
  RAG <--> Redis[(Redis drivee:rag)]
  RAG --> Harness
  Harness --> OpenAI[OpenAI]
```

Критическое состояние хранить транзакционно в PostgreSQL, keyed by driver/session: current order/stage/location, selected district/event, filters, shift goal, last resolved referent, earnings summary, `context_revision`, timestamps. Redis может хранить короткую копию `context_revision` на 1–5 min; mismatch всегда перечитывает PostgreSQL. Не хранить весь transcript; сохранять последние N (например 6) структурированных turn summaries и compacted facts, с driver/session key во всех queries и cache keys.

Уточнения разрешаются детерминированно: «через полчаса» читает `last_forecast_period` и меняет period; «там выгоднее» использует `selected_district/event`; «поехали туда» получает event→exit или selected district; «возьми второй» — только current visible order ordinal; «вечером» — local Yakutsk time; «ближе к дому» заменяет `work_area` на `home_direction`. Если referent просрочен/неоднозначен — краткое уточнение, не LLM guess. Между водителями нет shared session IDs, Redis prefixes включают driver/session and revision.

## 7. Целевая архитектура и маршруты

1. **Fast Path**: regex/intent + state transition, structured SQL, Event-time query, прогноз из подготовленных aggregate. Ноль LLM/embedding. Цель: <100 ms server-side.
2. **RAG Path**: для свободного вопроса по подготовленной афише/правилам. Сначала SQL filters (status, freshness, district/time), FTS top 20, semantic top 20 только если FTS confidence низкий; merge reciprocal-rank fusion, затем deterministic business ranking/freshness. В LLM уходит максимум 3–5 компактных фактов с URLs, не весь corpus; Harness остаётся ограниченным.
3. **Research Path**: только если локальный источник пуст/просрочен и вопрос не требует мгновенного действия. Не web-search в пути голосовой команды. Отдаёт «данные обновляются» или подтверждённый ответ после заранее запланированного refresh. OpenAI Web Search стоит $10/1k calls плюс content tokens; это fallback, не основной источник.

```mermaid
sequenceDiagram
  participant D as Driver
  participant R as Router
  participant P as PostgreSQL
  participant C as Redis
  participant H as Harness/OpenAI
  D->>R: phrase + session id
  R->>P: load minimal context by driver/session
  alt deterministic intent
    R->>P: validate/apply transaction
    R-->>D: short response
  else prepared knowledge
    R->>C: retrieval cache by query/context/version
    R->>P: SQL/FTS/(optional vector) candidates
    R->>H: question + 3-5 facts
    H-->>R: bounded answer/tool proposal
    R-->>D: response; action remains server-validated
  else stale/insufficient
    R-->>D: no invented fact; schedule/offer refresh
  end
```

## 8. События Якутска: источники и загрузка

Публичная доступность проверена только там, где источник ответил. Не утверждать API/RSS, пока это не задокументировано или не проверено контрактным тестом.

| Категория/источник | URL | Тип / автоматизация | Частота / полнота / достоверность | Ограничения и решение |
| --- | --- | --- | --- | --- |
| Саха театр | https://sakhatheatre.ru/ | Публичный HTML-календарь; на странице видны афиша и события | Официальный первичный источник, но на момент проверки часть времени отображалась «—» | HTML/embedded structured data проверять per fetch; не выдумывать end time; adaptive 6h, 1h за 24h до события |
| Администрация Якутска | https://yakutskcity.ru/ | Сайт не ответил инструменту | Потенциально официальный, полнота/automation не подтверждены | Ручная проверка robots/terms и feed/API до подключения; fallback — не использовать автоматически |
| Аэропорт Якутск | https://airport-yakutsk.ru/ | URL вернул техническую FastPanel страницу | Не пригоден на момент проверки | Найти подтверждённый операторский домен/API; не scrape этот URL |
| Погода: Yandex Weather | https://yandex.ru/dev/weather/ | Документированы REST и GraphQL; trial 7 дней | Коммерческий API, 150+ параметров | Нужен договор/доступ; poll 15–30 min, кэш 10 min |
| Погода: Open-Meteo | https://open-meteo.com/en/docs | Public JSON forecast, hourly precipitation/snow/wind/visibility etc. | Быстрый технический fallback; данные модели, не локальная диспетчерская истина | Проверить ToS/usage limits перед production; poll 30 min, TTL 10 min |
| Кино/спорт/концертные площадки | — | Надёжный универсальный API в исследовании не подтверждён | Разнородно | Список конкретных официальных площадок согласовать; предпочесть API/RSS/JSON-LD, HTML только последним |
| Дороги | — | Официальный машиночитаемый источник не подтверждён | Критическая свежесть | Не использовать для навигационных обещаний до подтверждённого feed/API |

Приоритет получения: webhook > documented API > RSS/JSON > JSON-LD > стабильный HTML с ToS/robots permission > manual import. DuckDuckGo/OpenAI Web Search пригодны только для discovery/Research Path, не как source-of-truth и не для каждого водительского запроса.

Pipeline: source adapter fetches conditional `ETag`/`Last-Modified` → raw payload/object storage or audit log → normalize to canonical event → validate timezone/coordinates/status → deduplicate `(source, source_event_id)` first, then conservative title+venue+start candidate for review → hash normalized content → transactionally upsert only changed row → enqueue embedding only when searchable text hash changes → bump source revision/invalidate cache after commit. Polling adaptive: 24h for distant events, 6h normal, 30–60m within 24h, 5–15m around start/end if source supports it; exponential backoff on failure. Unknown end/attendance remains NULL.

## 9. Публичные инженерные ориентиры

- [Uber Engineering](https://eng.uber.com/) публично описывает real-time marketplace, forecasting/dynamic pricing/matching и H3 geospatial indexing на уровне платформы. Это не раскрытие конкретной архитектуры Drivee-подобного помощника; заимствуем только принцип: spatial-temporal aggregates и deterministic serving path.
- [Lyft Engineering](https://eng.lyft.com/) автоматический доступ вернул 403; конкретные технические утверждения не использовались.
- Для Яндекс Про и inDrive в ходе исследования не найден надёжный публичный engineering-source, раскрывающий внутреннюю RAG/marketplace архитектуру; не делаем предположений. Публичная Yandex Weather API подтверждает только погодную интеграцию.
- [OpenAI embeddings](https://platform.openai.com/docs/guides/embeddings) — облачная векторизация и cosine retrieval; [OpenAI pricing](https://platform.openai.com/docs/pricing); [Web Search](https://platform.openai.com/docs/guides/tools-web-search).
- [PostgreSQL FTS](https://www.postgresql.org/docs/current/textsearch.html), [pgvector](https://github.com/pgvector/pgvector), [Redis patterns](https://redis.io/docs/latest/develop/clients/patterns/), [Open-Meteo](https://open-meteo.com/en/docs).

## 10. Ресурсы, риски и минимальная интеграция

Для 10k docs при 512 float32: сырые векторы ≈19.5 MiB; `halfvec` ≈9.8 MiB, без таблицы/index overhead. Redis budget определить в приложении отдельно (например ≤16 MiB/≤5k keys) и метриками; не полагаться на global eviction. Основная latency — облачный embedding (в тесте 2–4 s batch request), поэтому query embedding только на RAG cache miss, async не для action path, и precompute documents.

Риски: миграция/install pgvector требует согласования; FTS Russian configuration может отсутствовать; event HTML меняется/может запрещать crawling; stale cache; cross-driver leakage; LLM hallucination; API rate/cost. Митигации: strict scope and revision keys, source URL/freshness in facts, NULL instead of inferred event fields, fallback SQL answer, audit metrics, no direct state mutation from model.

После согласования минимально меняются/добавляются: `backend/voice/models.py` + migration (document/source run/context), `backend/voice/agenda.py` (SQL/FTS retrieval), новый изолированный `backend/voice/retrieval.py`, `cache.py`, `context.py`, `event_sources/`, management command/periodic runner; `harness.py` только через новый read-only observation; `settings.py` — только explicit RAG env limits. Не менять frontend, Channels config или чужие модули.

## 11. Пошаговый план

1. Согласовать 512 dimensions, cache budget, источники и pgvector decision; собрать ≥50 реальных labelled queries.
2. Добавить только PostgreSQL schema для source metadata, normalized searchable text/hash, context snapshot; migration/revert/test plan.
3. Реализовать FTS + SQL Fast Path и offline evaluation; измерить p50/p95/p99, index/disk, CPU, Recall/Precision/MRR/nDCG.
4. Добавить incremental embedding job с hash idempotency и batching; повторить 256/512/1536 на реальном наборе; не векторизовать неизменённое.
5. Только если exact scan не проходит SLO/corpus вырос — согласовать pgvector install и сравнить `vector(512)`, `halfvec(512)`, exact/HNSW/IVFFlat.
6. Добавить Redis cache-aside/singleflight с namespace, TTL, version invalidation and metrics; оставить выключенным, если нет измеримой пользы.
7. Подключить один verified event/weather source, contract tests, adaptive refresh and provenance UI/API fields.
8. Подключить RAG как read-only Harness observation; stress-test two drivers, stale data, cache stampede, source failure, clarifications.

## 12. Итог Git

До отчёта: чистое дерево. Отчёт — единственный добавленный файл этого исследования. `git add`, commit, push, branch switch не выполнялись.