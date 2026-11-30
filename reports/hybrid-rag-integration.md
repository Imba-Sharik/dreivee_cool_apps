# Hybrid RAG — этап 4: интеграция с Drivee AI Assistant

Дата: 1 декабря 2026. Интеграция ограничена backend. Frontend, STT/TTS, Channels, WebSocket, history.py, расчёт заказов/заработка, Compose и глобальные настройки PostgreSQL/Redis не менялись.

## Аудит предыдущего этапа

- `git status` до начала содержал только собственные незакоммиченные RAG/storage/report changes.
- В `reports/hybrid-rag-core.md` было несоответствие: фактически core tests к концу этапа 2 было 7, не 6. Исправлено.
- `data/experiments/rag_benchmark.py` отсутствовал в status, потому что `/data/experiments/` игнорируется `.gitignore`; `git check-ignore` подтвердил правило, `git ls-files` — файл не tracked. Скрипт перенесён в tracked `backend/voice/rag/benchmark.py`; старая собственная игнорируемая копия удалена.
- Устаревшая вложенная management command RAG была удалена: оставлены единственные Django commands в `voice/management/commands/`.

## Интегрированные компоненты

| Компонент | Реализация |
| --- | --- |
| `voice.rag.service` | Feature-flagged read-only facade: question gate, trusted session scope, minimal persistent context, bounded SQL candidates, optional query embedding, semantic retrieval, source URL/freshness facts, cache-aside fallback. Не выполняет state-changing actions и не вызывает LLM. |
| `demo_api.demo_events` | После существующих Fast Path agenda/history checks и до OpenAI interpreter выполняет RAG только при `DRIVEE_RAG_ENABLED=1` и event-like question. При flag=0 путь не трогает RAG, Redis, context или OpenAI embedding. |
| Context | Service создаёт context key `session:<UUID>` из server-side demo session UUID, не доверяет client `driver_id`. Cache key включает session/context revision. `DemoRide.state` остаётся источником истины поездки. |
| Retrieval | SQL active/status/time/freshness filters, candidate limit 200, ordering ongoing→upcoming→other then source freshness/ID. Это предотвращает произвольный first-200 prefix. Только после candidate selection читаются relevant embedding rows. |
| Cache key | SHA-256 normalized query + digest actual candidate source revisions + embedding model/dimensions + session/context revision. Персональные cache entries не shared between sessions. |
| Fast Path | Existing `agenda`, `history`, `local_intent`, orders/trip/earnings/demand commands execute before RAG and are unchanged. |
| Refresh | `refresh_rag_sources` is one-shot external-scheduler runner: due-by-source freshness, source-specific Redis lock, bounded `--limit`, invokes sync command. No cron, daemon or deployment change. |

`RagService` deliberately does not use RRF: stage-2 benchmark did not show improvement. FTS is not a semantic gate.

## Feature flag and safe activation

Default is off: `DRIVEE_RAG_ENABLED=0` (absence means off). `DRIVEE_RAG_EMBEDDING_DIMENSIONS` accepts 256/512/1536, default 512. Enabling requires all of:

1. approved backup and application of `voice.0003_rag_storage`;
2. verified, importable sources and documents;
3. incremental `index_rag --dimensions 512 --limit ...` run;
4. smoke test with the flag in a non-production environment;
5. monitoring source freshness/cache errors/OpenAI calls.

Disabling is immediate through the feature flag and falls back to prior routing; no migration rollback or data deletion is necessary.

## Real sources and actual data result

No OpenAI Web Search was used: official pricing makes Web Search a separate paid tool, and no separate approval was granted.

| Source | Confirmed accessible data | Automation result |
| --- | --- | --- |
| Саха театр `sakhatheatre.ru` | `robots.txt` permits all crawlers, sitemap lists `performances-sitemap.xml`; public WP REST root exposes `/wp/v2/performances` and `/wp/v2/performance_status`. Records have title, URL, publication/modified timestamps, taxonomy and empty ACF. | **Not imported as Event**: these timestamps are publication/modified times, not show time; no timezone-aware performance `startDate` in actual API payload. Treating publication date as event date would be fabricated. Existing adapter accepts only explicit JSON-LD Event with valid `startDate`. |
| СахаОпераБалет `sakha-opera.ru` | Official page and afisha reachable; robots only disallows a WP import-export upload directory. Public rendered content exposes dates such as «21, 22 и 23 мая». | **Not imported**: no explicit year/time in available payload, so mandatory Event `starts_at` cannot be safely constructed. |
| Русский драматический театр `rusteatr.ru` | Fetch tool could not reach site/robots. | No integration; no bypass attempted. |

The RAG source sync is genuinely reproducible and bounded, but current confirmed inputs yield zero safe `Event` records. This is a documented correctness blocker, not replaced by synthetic events. A date-only source would need a distinct `EventAnnouncement`/precision model, which was not added because `Event` requires timestamp and the scope asked to reuse it.

## Sync and indexing flow

`sync_rag_events` supports source choice, limit, dry-run, conditional headers, HTTP 304, source run/version, content hash, upsert by `(source, source_event_id)`, cancellation only when explicit, exact post-commit source cache invalidation. It does not run automatically.

`index_rag` selects current active docs, skips existing `(document, model, dimensions, content hash)`, batches only changed documents, validates OpenAI dimensions, stores float16 bytea in a transaction and retries failures twice. It never runs in a request path.

`refresh_rag_sources --limit 2` is ready for an approved external scheduler. Suggested external cadence: run every 15 min; each source decides due state from `freshness_seconds`; failures retain last confirmed data, and sync records failure. No claim of real-time is made.

## End-to-end coverage

Mock/integration tests cover:

- feature flag off: no RAG context/retrieval;
- event query gate, session-scoped cache key, bounded provenance;
- SQL candidate filtering and candidate-order test;
- float16 storage/retrieval/incremental indexing;
- context isolation/revision/reference resolution;
- source parsing with explicit JSON-LD fixture;
- existing Fast Path and all existing voice scenarios.

Real checks: official source/robots/API inspection and Redis concurrency only. A real event-to-user RAG response cannot be asserted until a source publishes a valid event occurrence timestamp and approved migration/data indexing happen. No mock result is presented as real event retrieval.

## Redis effectiveness and limits

Actual concurrency smoke test, temporary `drivee:rag:v1:*` keys only:

| Metric | Result |
| --- | ---: |
| Parallel writers | 12 |
| Successful writes | 2 |
| Parallel set period | 13.053 ms |
| Retrieval cache hit | 0.250 ms |
| Stored keys | 1 |
| `MEMORY USAGE` sum | 112 B |
| Owner-token second acquire blocked | yes |
| Acquire after owner release | yes |
| Keys after cleanup | 0 |

Budget lock intentionally permits only a small number of concurrent writers; lock contention returns a cache miss rather than blocking/failing retrieval. This is safe but not a throughput guarantee. The 112 B is Redis key allocation for this sample, not total service RSS. App limits remain 4 MiB payload-budget estimate, 1,000 cache keys and 8 KiB value; Redis global settings were not changed.

## Performance and cost

Existing stage-2 offline metrics remain the only corpus benchmark: SQL metadata p50 0.156 ms/p95 0.393 ms; lexical p50 0.780 ms; semantic query embedding network latency roughly 2–3 s per batch test. RAG is gated off by default and no Fast Path latency regression was measured because it does not execute in that path.

No new paid OpenAI calls were made in stages 3–4. Cost in this stage: $0. Query embedding cost after activation is cache-miss-only; expected rate must be measured after a real corpus/source is available. No backend RSS/CPU production measurement is claimed; test/benchmark process figures remain in earlier reports.

## Migration and deployment plan

1. `pg_dump`/existing backup procedure for `drivee`; record current `django_migrations` and table sizes.
2. Confirm no new `voice` migration conflicts: `python -m django makemigrations --check --dry-run` must be clean.
3. Apply `python -m django migrate` only in an approved maintenance window; verify `voice_ragdocument` and migration row.
4. Run `sync_rag_events --dry-run`, inspect source run output, then non-dry only when source has valid records.
5. Run `index_rag --dry-run`, approve token estimate, then bounded index command.
6. Keep `DRIVEE_RAG_ENABLED=0`; enable only on a non-production environment with real facts and cache/source monitoring.
7. Safe disable: set flag to 0; existing voice routes run unchanged. Migration rollback is not necessary for disable.

Current working `drivee` database was not migrated; its `django_migrations` has only `voice.0001_demo_ride` and `public.voice_ragdocument` is absent. Test DB migration succeeded and was destroyed.

## Files

Modified existing backend files: `backend/voice/models.py` (RAG model registration), `backend/voice/demo_api.py` (minimal gated read-only RAG call), `reports/hybrid-rag-core.md` (test count/path correction).

Created own files include RAG storage/service/repository/context/source/codec/indexer/tests/benchmark, `0003_rag_storage.py`, RAG management commands (`index_rag`, `sync_rag_events`, `refresh_rag_sources`) and reports. Removed own obsolete files: ignored `data/experiments/rag_benchmark.py` and nested duplicate RAG management command package.

## Remaining blockers

- No currently verified source offers a safe concrete future event occurrence with timezone-aware start time, so real Event import/RAG answer is intentionally unavailable.
- Harness ObservationTool was not changed: direct pre-retrieval avoids an extra LLM/tool loop and preserves `MAX_OBSERVATIONS=2`. RAG facts do not mutate state.
- No external Web Search call was authorized.
- Production migration/data load/feature activation require explicit approval.