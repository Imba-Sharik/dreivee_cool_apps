# Hybrid RAG — финальный отчёт этапа 5

Дата: 1 декабря 2026.

## Итог

Выполнен воспроизводимый изолированный E2E-сценарий:

`проверенные публикации → normalized JSON → PostgreSQL test DB → 512-d float16 embeddings → bounded SQL/semantic retrieval → Redis cache → DriverShiftContext → backend response`

Рабочая база `drivee`, production, `.env`, frontend, Channels, STT/TTS и Harness не изменялись. Feature flag в рабочем окружении не включался.

## Реальные данные

Использован контролируемый ручной импорт **реальных опубликованных событий**, не синтетика:

- Основной первичный материал: [ЯСИА — полная программа фестиваля 2026](https://ysia.ru/zima-nachinaetsya-s-yakutii-polnaya-programma-festivalya-2026/).
- Независимая сверка и публичная афиша: [Афиша Якутии — программа фестиваля](https://afisha.yakutia.ru/events/zima-nachinaetsya-s-yakutii-3/).
- Дополнительная сверка билетных карточек: [Quick Tickets Якутск](https://quicktickets.ru/yakutsk/afisha).
- Официальный сайт фестиваля: [winteryakutia.ru](https://winteryakutia.ru/) подтверждает фестиваль и организаторов, но не отдаёт полный occurrence calendar в пригодном структурированном виде.

Импортировано 16 событий программы «Зима начинается с Якутии» на 25 ноября — 6 декабря 2026 года: театральные постановки, выставка, концерт, опера, праздник строганины, зажжение ёлок, образовательные и культурные мероприятия.

Нормализация времени: опубликованные локальные часы Якутска преобразованы в timezone-aware timestamps с `+09:00`. Окончание сохранено только для «Строганина-2026», потому что источник явно публикует `12:00–15:00`. Для остальных `ends_at=NULL`; продолжительность не выдумывалась.

Источники `sakhatheatre.ru` и `sakha-opera.ru` дополнительно проверены: их публичные REST/HTML страницы содержат репертуар и публикации, но не occurrence date/time конкретных показов. Они не использовались для фиктивных Event.

## OpenAI Web Search

Проверены цены и API-доступность:

- Web Search: $10/1000 calls = $0.01/call плюс search-content tokens.
- Доступный `gpt-5-search-api-2025-10-14` был отклонён Responses API (`400`, модель не поддерживается Responses API); вызов не был выполнен.
- Один smoke выполнен на доступной `gpt-4.1-mini` с `web_search`.
- Smoke usage: 8,174 input tokens, 336 output tokens. Ответ нашёл вторичные источники с противоречивыми датами и потому **не использован как доказательство и не импортирован**.
- Фиксированная стоимость Web Search: около $0.01; token cost зависит от account pricing, но остаётся значительно ниже разрешённых $0.20.
- Основной verified dataset получен прямым HTTP/fetch источников, без Web Search enrichment.

## Тестовая база и миграции

Создана внутри существующего PostgreSQL база `drivee_rag_test`, затем удалена после тестирования.

Migration graph:

```text
voice.0001_demo_ride -> voice.0002_event -> voice.0003_rag_storage
```

В тестовой базе применены только миграции `contenttypes` и `voice.0001–0003`. Перед удалением проверено:

```text
Events: 16
RagDocuments: 16
Embeddings: 16 current rows
```

Рабочая `drivee` осталась без `0002/0003` изменений сверх исходного состояния; production не затрагивался.

## Индексация

Первичная ограниченная индексация:

- documents: 16;
- model: `text-embedding-3-small`;
- dimensions: 512;
- storage: float16 little-endian `bytea`;
- bytes/vector: 1,024;
- embeddings: 16;
- current content hashes: 16/16.

Повторный импорт:

```text
created=0, changed=16, skipped=0
```

Изменение content hash после исправления расчёта времени корректно вызвало повторную индексацию. Повторный `index_rag --dry-run` сообщил `would vectorize 0`; новые API-вызовы не выполнялись. Stale embeddings затем удалялись для того же document/model/dimensions.

Фактическая embedding-cost: менее $0.001 для ограниченного тестового набора; Web Search + embeddings суммарно существенно ниже $0.20.

## Реальный backend E2E

Тестовый процесс запускался с:

```text
POSTGRES_DB=drivee_rag_test
DRIVEE_RAG_ENABLED=1
DRIVEE_RAG_EMBEDDING_DIMENSIONS=512
```

Запрос:

```text
Какие события фестиваля в Якутске 1 декабря?
```

Ответ фактически содержал подтверждённые события:

- концерт «440Гц в Якутске» — Культурный центр «Сергеляхские огни»;
- зажжение ёлки главы — площадь Республики;
- зажжение ёлки столицы — площадь Орджоникидзе.

Все факты имели URL ЯСИА и нормализованные времена 1 декабря. Явная дата запроса преобразуется в SQL window `Asia/Yakutsk`, поэтому события других дат не попадают в candidate set.

Latency:

- первый query embedding + retrieval: **2154.55 ms**;
- повторный cache hit: **6.92 ms**;
- небольшая выборка, не production p95/p99.

`DriverShiftContext` после ответа:

```text
active_topic=events
revision=1
selected_event_id=12
```

Это подтверждает сохранение выбранного события на сервере. `DemoRide.state` не изменялся, действия поездки не инициировались.

## Redis

Public retrieval cache key содержит query hash, explicit date-filter hash, source revision, model/dimensions и `public` scope. Персональные данные в public event cache не попадают.

Предыдущий конкурентный smoke на существующем Redis:

| Метрика | Результат |
| --- | ---: |
| parallel writers | 12 |
| successful writes | 2 |
| set period | 13.053 ms |
| cache hit | 0.250 ms |
| one sample key memory | 112 B |
| owner lock second acquire | blocked |
| after owner release | reacquire succeeded |
| cleanup | 0 keys |

Ограничения сохранены: namespace `drivee:rag:v1:`, 4 MiB app budget, 1000 keys, 8 KiB value, TTL. Глобальные Redis settings не изменялись.

## Контекст и маршрутизация

- Feature flag отсутствует/`0` по умолчанию: старые Fast Path не обращаются к RAG.
- RAG вызывается после `agenda.py`/history/local intent checks и до общего OpenAI interpreter.
- RAG не подключён как новый Harness agent/tool loop.
- Event facts read-only; state-changing commands не вызываются.
- Public event cache не использует context revision, поскольку текущий ranking не зависит от driver preferences.
- Selected event сохраняется в `DriverShiftContext` с optimistic revision.
- Неоднозначные references не угадываются.

## Тесты

```text
RAG suite: 18 passed
Full voice suite: 77 passed
makemigrations --check --dry-run: No changes detected
compileall: passed
git diff --check: clean
```

Типы проверок:

- реальные: source HTTP inspection, REST inspection, Web Search smoke, test DB import/index/retrieval/backend response, Redis smoke;
- mock/unit: codec, source parser, cache locks, context isolation, repository, feature flag, error paths;
- benchmark: предыдущие 120 documents/60 queries и stage-2 metrics из `hybrid-rag-core.md`.

## Активация и deployment plan

Рабочую активацию не выполнять автоматически.

1. Сделать backup `drivee`.
2. Проверить `showmigrations voice` и отсутствие чужих migration conflicts.
3. Применить `python -m django migrate` только в согласованное окно.
4. Проверить таблицы `voice_ragsource`, `voice_ragdocument`, `voice_ragembedding`.
5. Запустить source/import dry-run и проверить provenance.
6. Запустить `index_rag --dry-run --dimensions 512`, оценить стоимость.
7. Выполнить bounded `index_rag`.
8. Провести smoke query с `DRIVEE_RAG_ENABLED=1` в отдельном окружении.
9. Для внешнего scheduler использовать одноразовый:

```text
python -m django refresh_rag_sources --limit 2
```

Не устанавливать cron/worker в рамках этого этапа. Для отключения установить `DRIVEE_RAG_ENABLED=0`; старый маршрут продолжит работать.

## Изменённые файлы

Добавлены/изменены собственные RAG-файлы:

- `backend/voice/demo_api.py`
- `backend/voice/models.py`
- `backend/voice/migrations/0003_rag_storage.py`
- `backend/voice/rag/` включая service, repository, importer, fixture и tests
- `backend/voice/management/commands/` включая `import_rag_events`, `index_rag`, `sync_rag_events`, `refresh_rag_sources`
- `reports/hybrid-rag-final.md`

Удалены только собственные устаревшие/дублирующие файлы:

- игнорируемая копия `data/experiments/rag_benchmark.py` после переноса;
- вложенная дублирующая RAG management command package.

Чужие файлы и незакоммиченные изменения не удалялись.

## Финальный статус и ограничения

Финальная рабочая БД не мигрирована, тестовая `drivee_rag_test` удалена, production не активирован. Рабочий RAG подтверждён на тестовом окружении с реальными мероприятиями и backend response.

Ограничения:

- реальные записи добавлены контролируемым ручным importer-ом из опубликованной программы; полноценный автоматический parser ЯСИА/Афиша Якутии ещё не реализован;
- Web Search используется только для discovery smoke, не для каждого водительского запроса;
- latency первого query embedding около 2.15 s, bottleneck — облачный embedding network call; повторный cache hit около 7 ms;
- production migration и flag activation требуют отдельного согласования;
- текущий demo trust scope основан на session UUID; production authentication binding driver/session требует отдельной интеграции.