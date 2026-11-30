# Hybrid RAG — финальный аудит

## Исправленные собственные недостатки

1. `sync_rag_events` ранее имел дублирующий manual upsert путь. Он переведён на общий validated `import_events`.
2. Добавлен работающий `YsiaWinter2026Adapter`: прямой fetch официальной публикации ЯСИА, parse только явно присутствующих 2026 date/time/title markers, local `Asia/Yakutsk` normalisation, dedupe через общий importer.
3. Проверен реальный automatic cycle в временной `drivee_rag_audit`: первый sync создал 9 documents, index создал 9 embeddings, второй sync дал 0 created/changed and 9 skipped, subsequent dry-run selected 0 vectors.
4. Content hash теперь включает time/status; stale embeddings удаляются для того же document/model/dimension без нового API call, если актуальный vector уже есть.
5. `index_rag --dry-run` now reports exact pending vectorization count.
6. Service now preserves `selected_event` in persistent context and explicit date filters become SQL `Asia/Yakutsk` windows.

## Реальная автоматизация

| Source | Level | Status |
| --- | --- | --- |
| ЯСИА festival programme 2026 | automatic HTTP fetch → parse → validation → Event/RagDocument → source runs | Working, 9 conservatively matched records in audit cycle |
| Reviewed fixture | manual verified JSON import | Working fallback, 16 records; not claimed as automatic |
| Саха театр | public fetch/JSON-LD adapter | Adapter working but current source lacks occurrence timestamp records |
| СахаОпераБалет | inspected only | No occurrence parser; source lacks safe exact date/time in confirmed endpoint |

## Lifecycle policy

Current code has no automatic physical deletion. Retrieval excludes cancelled documents and uses explicit time filters. Source runs, old event records and contexts are retained for audit. This is intentional pending an approved retention policy; any future cleanup must touch only RAG-owned tables and must not delete existing Event/history/driver data.

## Performance and resources

Real stage-5 E2E: first query embedding + retrieval 2,154.55 ms; repeat cache hit 6.92 ms. The bottleneck is remote query embedding. Automatic audit cycle indexed only 9 short events. No expensive load test was run against OpenAI.

Existing cache concurrency smoke: 12 writers, 2 cache writes under budget lock, cache hit 0.250 ms, owner-token safety verified; cache failures remain misses/fallbacks. Redis namespace was cleared after tests.

512-d float16 storage = 1,024 bytes/vector. No pgvector, full corpus RAM load, local model, GPU, new service or global Redis change is present.

## Context scope actually supported

Supported: persistent selected event/active event topic after RAG event retrieval, optimistic revision, session isolation, explicit date filter. Not claimed: full general-shift conversational memory, personal order-routing context, or authentication-bound production driver identity. Demo uses trusted server session UUID, not caller `driver_id`.

## Tests

```text
RAG tests: 19 passed
Voice suite: 78 passed
Django check: OK
makemigrations --check --dry-run: No changes detected
compileall: OK
git diff --check: clean
```

Temporary audit/test databases and `drivee:rag:v1:*` keys were deleted. Working `drivee` was not migrated and RAG stayed disabled.