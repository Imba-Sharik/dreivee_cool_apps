# Hybrid RAG — этап 3: storage, источники и контекст

Дата: 1 декабря 2026.

## Реализовано

Добавлен persistent слой в изолированной RAG-зоне без интеграции в Harness/voice route:

- `backend/voice/rag/models.py` — `RagSource`, `RagSourceVersion`, `RagSourceRun`, `RagDocument`, `RagEmbedding`, `DriverShiftContext`.
- `backend/voice/migrations/0003_rag_storage.py` — отдельная migration, не применённая к рабочей базе.
- `backend/voice/rag/codec.py` — portable little-endian IEEE-754 float16 codec.
- `backend/voice/rag/repository.py` — SQL metadata filters и bounded semantic retrieval; embedding rows читаются только по отфильтрованным document IDs и content hash.
- `backend/voice/rag/indexer.py` — idempotent incremental embedding persistence, batch client, retry с exponential backoff.
- `backend/voice/management/commands/index_rag.py` — ручная индексация, `--limit`, `--source`, `--dimensions`, `--dry-run`.
- `backend/voice/rag/context.py` — optimistic revision, row lock, максимум 6 компактных сообщений, изоляция `(driver_id, session_id)`, deterministic references.
- `backend/voice/rag/sakha_theatre.py` — консервативный JSON-LD adapter для Саха театра.
- `backend/voice/management/commands/sync_rag_events.py` — ручной fetch/parse/upsert, run/version logging, limit, dry-run, conditional headers, 304 handling, safe source cache invalidation.
- `backend/voice/rag/benchmark.py` — benchmark перенесён из игнорируемого `/data/experiments/` в tracked RAG-зону; старая собственная копия удалена.

`voice/models.py` импортирует RAG-модели только для регистрации Django. `Event` и `DemoRide` не дублируются: `RagDocument.event` — optional one-to-one ссылка на существующий Event; `DriverShiftContext` не хранит state переходов поездки.

## PostgreSQL схема

- `RagSource`: source identity, URL, ETag/Last-Modified, last success, freshness and revision.
- `RagSourceVersion`: immutable source revision/hash/fetch timestamp.
- `RagSourceRun`: status (`ok`, `not_modified`, `failed`, `locked`), counters and error detail.
- `RagDocument`: canonical searchable text fields, source ID/URL, status, content hash/version, time/district indexes, optional existing Event.
- `RagEmbedding`: document/model/dimensions/format/hash/version and `bytea` (`BinaryField`) vector. Unique `(document, model, dimensions, content_hash)`.
- `DriverShiftContext`: `(driver_id, session_id)` unique, revision, selected references, constraints/preferences/goal and last 6 compact messages.

For 512 dimensions float16 payload is exactly 1,024 bytes; 256 = 512 bytes; 1536 = 3,072 bytes. Storage does not hard-code 512: management command and embedding model accept 256/512/1536.

Migration validation:

```text
django makemigrations --check --dry-run -> No changes detected
django test voice.rag -> 12 tests OK
```

The migration was applied only to Django's temporary `test_drivee` during tests and destroyed afterwards. It was not applied to the existing `drivee` database; a direct `index_rag --dry-run` there correctly returns a controlled migration-required error.

## Float16 validation

`encode_float16` uses explicit little-endian `struct.pack("<...e")`; decode validates exact `2 * dimensions` length, finite values and non-zero vector. Tests cover byte order, round-trip, zero vectors and corruption. Semantic comparison decodes only bounded candidates and uses Python float arithmetic. No pgvector or PostgreSQL extension was installed.

## Retrieval repository

`RetrievalRepository.candidates()` performs SQL filtering before vector reads:

- active status;
- optional district;
- optional start/end windows;
- optional source freshness;
- deterministic time/ID ordering;
- hard candidate limit (default 200).

`semantic()` then fetches only matching embedding rows by document IDs, model, dimensions, serialization and current content hash. Missing/stale/corrupt embeddings are skipped; the document remains available to SQL retrieval. FTS is not a mandatory gate, avoiding the previously measured weak Russian FTS recall.

## Incremental indexing

The management command never runs inside a driver request. It selects active documents, skips an existing current `(hash, model, dimensions)` embedding, sends only changed documents to OpenAI, validates dimensions via the existing client, encodes float16 and stores within a transaction. Timeout/API failures retry at most twice; the command reports an error rather than changing partial rows. `--dry-run` does not call OpenAI.

No mass indexing was executed and no new paid API calls were made during this stage.

## Events source

The only implemented event adapter is `https://sakhatheatre.ru/`.

Verified facts:

- `https://sakhatheatre.ru/robots.txt` returns `User-agent: *` with empty `Disallow` and sitemap `https://sakhatheatre.ru/sitemap_index.xml`.
- The public page visibly contains an afisha and performance cards, but the fetched page exposes session times as `—` in the rendered text and did not provide a confirmed event `startDate` in the inspected HTML output.
- Adapter accepts only explicit JSON-LD `Event`/`TheaterEvent` objects with valid timezone-aware `startDate` and title. `endDate`, venue, cancellation and URL are used only when explicitly present. No end time, attendance, capacity, coordinates or date is inferred.
- A fixture test confirms one explicit JSON-LD event is normalized and missing `ends_at` remains `NULL`.

Therefore no real event was imported during this stage: the available page did not provide a safe required `starts_at` record. This is intentional correctness, not a missing fallback. The sync command is ready for a reviewed JSON-LD response, but no scheduler/cron/worker was installed.

Sync features: source selection, limit, dry-run, bounded adapter mechanism, ETag/Last-Modified, 304, content hash, source revision/run audit, upsert by `(source, source_event_id)`, cancellation status, and precise cache invalidation after commit. Existing `Event` remains the event source of truth.

## Driver context

`DriverShiftContext` stores only compact RAG/dialog context. Existing `DemoRide.state` remains the authority for order/stage transitions; `history.py` was not changed. `update_context` uses `select_for_update` and expected revision, preventing lost updates. Context is isolated by driver and session. `resolve_reference` handles only unambiguous stored references: half-hour forecast, selected event/district departure, evening topic, home direction and visible second order; unknown references return `None` rather than guessing.

No working voice path or Harness was changed.

## Redis

Existing `RagCache` remains fail-open with namespace `drivee:rag:v1:`, 4 MiB app budget, 1,000 keys, 8 KiB value, TTL 120 s and owner-token locks. Added exact-key `invalidate()`. Event sync invalidates only `cache:source:<name>` after PostgreSQL commit; it does not scan/delete unrelated keys. Existing Redis global settings and Channels are untouched.

No new Redis concurrency benchmark was run in this stage beyond the stage-2 smoke result (write 0.406 ms, read 0.141 ms, payload allocation 136 B). Payload size is not a claim about total Redis RSS; service overhead remains excluded. No production cache keys were created by the source sync because sync was not run against real data.

## Tests and resources

- RAG tests: **12 passed** (codec, repository filtering, incremental indexing, context isolation/revision, adapter, cache and core).
- Existing voice suite: **71 passed**, no regressions.
- `makemigrations --check --dry-run`: **No changes detected**.
- `compileall` for RAG and command: passed.
- `git diff --check`: passed at final verification.
- Test database: temporary `test_drivee`, destroyed after tests. Production `drivee` schema/data unchanged.
- No OpenAI calls, mass indexing or extra dependencies in this stage; API cost: **$0**.

## Known limitations

- Existing production DB has not received `0003`; applying it requires separate approval and backup procedure.
- Source adapter does not parse arbitrary HTML because only JSON-LD fields with explicit dates are safe without inventing data; the current page did not yield an importable event.
- `sync_rag_events` currently uses the reviewed adapter and manual invocation only; no scheduler or adaptive polling process is installed.
- Context is not connected to current voice route/Harness by design.
- RRF remains disabled; FTS remains optional candidate support, not a semantic gate.
- No pgvector, ANN index or full-corpus RAM load.

## Changes and removed own files

Created/changed: the RAG files listed above, `voice/models.py`, `voice/migrations/0003_rag_storage.py`, two standard management commands and this report. The old own ignored `data/experiments/rag_benchmark.py` was moved to `backend/voice/rag/benchmark.py`; no unrelated files were deleted. No previous RAG core component was removed as obsolete.

Final Git checks were run without `git add`, commit, push, branch switch, reset, clean or stash. Integration with Harness and production user scenarios remains intentionally pending.