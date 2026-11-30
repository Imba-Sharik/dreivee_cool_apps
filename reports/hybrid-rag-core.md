# Hybrid RAG core — этап 2

Дата: 1 декабря 2026. Ядро реализовано изолированно в `backend/voice/rag`; существующие Harness, Django models/migrations, demo routes, Channels, Redis/PostgreSQL configuration, frontend и `.env` не менялись.

## Созданные компоненты

| Файл | Назначение |
| --- | --- |
| `backend/voice/rag/core.py` | Нормализация русского текста, stable SHA-256 content hash, поисковый text view, metadata prefilter с лимитом, lexical baseline, cosine, float16 round-trip, bounded semantic top-K, RRF и deterministic tie-break by document ID |
| `backend/voice/rag/embeddings.py` | `text-embedding-3-small`, dimensions 256/512/1536, batches по 128, content-hash incremental selection, строгая проверка размерности; persistence намеренно у вызывающего кода |
| `backend/voice/rag/cache.py` | fail-open Redis cache, namespace `drivee:rag:v1:`, value/key/total-budget limits, TTL, owner-token singleflight, Lua compare-and-delete; budget check serialised short lock |
| `backend/voice/rag/sources.py` | async Source Adapter protocol и conditional HTTP fetch (`ETag`, `Last-Modified`, timeout); parser намеренно не реализован без проверки ToS/источника |
| `backend/voice/rag/test_rag.py` | 7 unit tests на момент завершения этапа 2 |
| `backend/voice/rag/benchmark.py` | воспроизводимый benchmark, только temporary PostgreSQL table и JSON result |
| `data/experiments/out/rag/latest_offline.json`, `latest_embeddings.json` | воспроизводимые offline и cloud-результаты (каталог игнорируется Git) |

## Проверки

```
docker compose run --rm --no-deps ... backend python -m django test voice.rag.test_rag --verbosity 2
Ran 7 tests — OK
```

`python -m compileall -q voice/rag` также проходит. Для Django test добавлен только read-only mount существующих frontend demo data: это необходимо текущему `work_area.py` при system check; RAG его не читает.

## Реальные benchmark-измерения

Набор: 120 обезличенных synthetic event/knowledge documents, 60 русских запросов, включая разговорные формулировки, словоформы и STT-подобные сокращения («прям щас», «ток», «Сайсар»). Это не водительские данные и не production corpus. PostgreSQL создаёт `TEMP TABLE` и GIN index только в соединении benchmark; после закрытия постоянных объектов нет.

| Метод | Recall@1 | p50 | p95 | Комментарий |
| --- | ---: | ---: | ---: | --- |
| dependency-free lexical | 0.4833 | 0.851 ms | 1.409 ms | baseline, нет stemming/fuzzy matching |
| PostgreSQL FTS `simple` | 0.0000 | 0.258 ms | 0.535 ms | `plainto_tsquery` AND и отсутствие русского stemming делают его лишь быстрым candidate channel |
| PostgreSQL FTS `russian` | 0.0833 | 0.410 ms | 0.672 ms | словоформы лучше, но разговорные/дополнительные термины всё ещё miss |
| embeddings 256 semantic float32 | 0.7667 | API docs 2668 ms; queries 1975 ms | — | 1 KB/vector |
| embeddings 512 semantic float32 | 0.7667 | API docs 2571 ms; queries 2131 ms | — | **2 KB/vector; выбранный default** |
| embeddings 1536 semantic float32 | 0.7667 | API docs 3007 ms; queries 2453 ms | — | 6 KB/vector, преимущества не показал |
| float16 semantic, все dimensions | 0.7667 | local exact scan | — | quality loss не выявлен на этом наборе; 512 = 1 KB/vector |
| RRF hybrid 256 / 512 / 1536 | 0.7167 / 0.7333 / 0.7667 | не отдельный API путь | — | не улучшил semantic; не включать без calibration |

Peak RSS процесса benchmark: 65,460 KiB; это включает Python, OpenAI SDK и PostgreSQL client, не server-side index. Один final embedding run: 5,847 input tokens на размерность, шесть batch calls; по $0.02/1M tokens ≈$0.000351. Всего два расширенных прогона ≈$0.000702, ниже согласованного $0.01.

Redis smoke measurement на существующем Redis: write 0.406 ms, read 0.141 ms, один JSON retrieval entry занял 136 B; собственные `drivee:rag:v1:*` ключи сразу удалены, остаток namespace = 0. Redis usage после теста 1.13 MB. Это доказывает доступность/минимальную latency, но не доказывает production hit-rate; включать cache только после метрик `hit_rate`, p95 и API calls avoided.

## Решение по хранению и retrieval

1. Fast Path — существующий SQL/правила, без нового ядра, embeddings и LLM.
2. Для будущего RAG сначала PostgreSQL metadata filtering (status, time, district, source freshness) и FTS top candidates. Ядро принимает уже ограниченный iterable и дополнительно имеет `candidate_limit=200`; full corpus scan на каждом запросе не допускается.
3. В vectors хранить content hash, dimension, format и bytes. Предложение миграции **не применялось**: отдельная `RagDocument`/`RagEmbedding` table, `embedding_f16 bytea`, `content_hash char(64)`, unique `(document_id, content_hash, dimensions)`. Перед cosine bytes декодируются только после SQL prefilter, максимум 200 кандидатов.
4. Default: 512 dimensions, float16 at rest (≈1 KB/vector); сравнение cosine выполняется float32 after bounded decode. При 10k docs raw vectors ≈9.8 MiB, без row/index overhead. Float32 нужен как fallback до проверки portability binary16 serialization in Django/PostgreSQL.
5. pgvector не устанавливался. Обоснованный threshold для отдельного решения: corpus >10k searchable vectors **и** measured bounded exact scan p95 превышает RAG budget (например 30 ms CPU) при реальной concurrent load. До этого SQL prefilter + exact scan проще и экономнее. При переходе benchmark `halfvec(512)` against float16 storage и HNSW/IVFFlat обязателен.

## Redis policy

Start limits в коде: max 1,000 keys, max value 8 KiB, 4 MiB app budget (ниже утверждённых 16 MiB), retrieval TTL 120 seconds, locks 10 seconds. Namespace включает только `drivee:rag:v1:`. Error/lock contention означает cache miss, не отказ retrieval. Никакие чужие keyspace/global Redis settings не затрагиваются.

Не кэшировать действия поездки, полный документ corpus или векторный index. Кэшировать только compact IDs/scores и, после отдельного proof, content-hash-keyed query embedding. Invalidation — future PostgreSQL transaction `on_commit`: source version in cache key + short TTL; эта интеграция пока отсутствует.

## Городские источники и Source Adapter

Подтверждённый доступный первичный источник: [Саха академический театр](https://sakhatheatre.ru/) — публичный HTML-календарь/афиша. При предыдущей проверке часть событий не содержала времени, поэтому fields остаются NULL, не выводятся. [Yandex Weather API](https://yandex.ru/dev/weather/) документирует REST/GraphQL и trial; [Open-Meteo](https://open-meteo.com/en/docs) предоставляет JSON forecast. Эти два источника — погода, не подтверждение городского мероприятия.

Дополнительные официальные афиши/дороги/аэропорт не интегрировались: автоматическая допустимость/API/RSS не была подтверждена; прежний airport URL вернул техническую страницу. Новый `SourceAdapter` не запускает poller, cron или HTML parsing. Для каждого источника до реализации нужен review robots/ToS, стабильный source ID и fixture с реальным ответом.

## Точки интеграции — не выполнены

- `voice.models` + новая migration: RagDocument/RagEmbedding/source version/context snapshot.
- `import_events`: after atomic upsert, create/refresh document only on changed content hash and schedule embedding outside request path.
- `agenda.py`/новый retrieval façade: SQL filters → FTS candidates → isolated `hybrid_search`.
- `harness.py`: только новый read-only ObservationTool; tool actions и existing scenarios не меняются.
- settings: explicit RAG cache limits/feature flag only after agreement.

## Ограничения

Synthetic dataset intentionally measures relative behaviour, not production relevance. SQL structural lookup is already owned by existing modules and was not duplicated; its future performance must be measured on agreed persistent RAG schema. FTS benchmark uses an AND query to expose baseline limitation; production query shaping/ranking requires separate calibration. No pgvector, source parser, database migration, server-side context, background worker or voice integration has been introduced.