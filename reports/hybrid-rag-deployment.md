# Hybrid RAG: инструкция DevOps

## Границы

RAG выключен по умолчанию. Не применять миграции и не включать `DRIVEE_RAG_ENABLED` без владельца проекта, backup PostgreSQL и проверки источника. Эта инструкция не требует нового сервиса, pgvector, изменения Redis maxmemory, Channels или Docker Compose.

## Переменные окружения backend

Существующие обязательные переменные backend:

```text
POSTGRES_HOST
POSTGRES_DB
POSTGRES_USER
POSTGRES_PASSWORD
REDIS_URL
DJANGO_SECRET_KEY
DJANGO_ALLOWED_HOSTS
OPENAI_API_KEY
OPENAI_MODEL
```

Новые optional RAG variables передаются backend-процессу только после согласования:

```text
DRIVEE_RAG_ENABLED=0                 # default; set 1 only after data smoke test
DRIVEE_RAG_EMBEDDING_DIMENSIONS=512 # allowed: 256, 512, 1536
```

`OPENAI_MODEL` остаётся моделью существующего voice assistant. RAG indexing uses fixed `text-embedding-3-small`; не передавать ключи на frontend.

## Preflight

Из корня на уже работающем стенде:

```sh
docker compose ps
curl -fsS http://localhost/api/health/
docker compose exec -T backend python -m django check
docker compose exec -T backend python -m django showmigrations voice
docker compose exec -T backend python -m django makemigrations --check --dry-run
docker compose exec -T backend python -m django migrate --plan
docker compose exec -T postgres psql -U drivee -d drivee -Atc "SELECT extname FROM pg_extension ORDER BY extname;"
docker compose exec -T redis redis-cli ping
```

Check OpenAI without exposing the key:

```sh
docker compose exec -T backend python -c "import os; from openai import OpenAI; assert os.getenv('OPENAI_API_KEY'); print([m.id for m in OpenAI(timeout=20).models.list().data if m.id == 'text-embedding-3-small'])"
```

Expected migration order:

```text
voice.0001_demo_ride -> voice.0002_event -> voice.0003_rag_storage
```

## Backup and migration

Before migration, DevOps creates and validates a PostgreSQL backup according to existing backup policy. Example logical backup inside the existing PostgreSQL service:

```sh
docker compose exec -T postgres pg_dump -U drivee -d drivee -Fc > drivee-before-rag.dump
```

Inspect the plan again, then apply only after approval:

```sh
docker compose exec -T backend python -m django migrate --plan
docker compose exec -T backend python -m django migrate
docker compose exec -T postgres psql -U drivee -d drivee -Atc "SELECT to_regclass('public.voice_ragdocument'), to_regclass('public.voice_ragembedding');"
```

Do not use `--fake`. If the plan includes migrations outside approved `voice.0002_event` and `voice.0003_rag_storage`, stop and resolve the conflict first.

## Data loading and indexing

The repository contains a reviewed, manually confirmed fallback program:

```text
backend/voice/rag/fixtures/winter_yakutia_2026_verified.json
```

Its provenance is YSIA’s published programme. This is a controlled manual import, not a claim of automatic scraping.

Dry run then import:

```sh
docker compose exec -T backend python -m django import_rag_events /app/voice/rag/fixtures/winter_yakutia_2026_verified.json --source ysia_winter_yakutia_2026 --base-url https://ysia.ru/ --dry-run
docker compose exec -T backend python -m django import_rag_events /app/voice/rag/fixtures/winter_yakutia_2026_verified.json --source ysia_winter_yakutia_2026 --base-url https://ysia.ru/
```

Automatic reviewed-source path:

```sh
docker compose exec -T backend python -m django sync_rag_events --source ysia_winter_yakutia_2026 --dry-run
docker compose exec -T backend python -m django sync_rag_events --source ysia_winter_yakutia_2026 --limit 20
```

Index only changed documents. First inspect expected API work:

```sh
docker compose exec -T backend python -m django index_rag --source ysia_winter_yakutia_2026 --limit 20 --dimensions 512 --dry-run
docker compose exec -T backend python -m django index_rag --source ysia_winter_yakutia_2026 --limit 20 --dimensions 512
```

Verify data:

```sh
docker compose exec -T postgres psql -U drivee -d drivee -Atc "SELECT count(*) FROM voice_event; SELECT count(*) FROM voice_ragdocument; SELECT dimensions, octet_length(vector), count(*) FROM voice_ragembedding GROUP BY dimensions, octet_length(vector);"
```

For 512 dimensions, expected float16 payload is `1024` bytes/vector.

## Activation and smoke test

Provide `DRIVEE_RAG_ENABLED=1` and optional dimensions only to the backend process using the approved deployment secret/environment mechanism; do not modify `.env` in the repository. Restart/redeploy backend using existing DevOps procedure.

RAG is disabled again by setting `DRIVEE_RAG_ENABLED=0` and restarting backend. No data migration rollback is needed for disable.

Existing APIs:

```text
GET  /api/health/
POST /api/voice/answer/
POST /api/demo/command/
```

After enabling, use the existing voice/text API contract with a demo session and a factual query such as:

```text
Какие события фестиваля в Якутске 1 декабря?
```

Verify that response facts correspond to stored source URLs. Fast commands such as `Ставь 500` must still use their existing route and must not create RAG cache keys.

## Periodic refresh

No cron or worker is installed by this change. An external approved scheduler may invoke the one-shot command every 15 minutes:

```sh
docker compose exec -T backend python -m django refresh_rag_sources --limit 2
```

Each source decides whether it is due using `freshness_seconds`; locks prevent duplicate runs. Follow refresh with the explicit bounded indexing command shown above. This separation keeps paid embeddings explicit and reviewable.

## Monitoring

```sh
docker compose logs --since 15m backend
docker compose exec -T postgres psql -U drivee -d drivee -Atc "SELECT source_id,status,fetched,created,changed,skipped,started_at,finished_at,detail FROM voice_ragsourcerun ORDER BY id DESC LIMIT 20;"
docker compose exec -T postgres psql -U drivee -d drivee -Atc "SELECT name,revision,last_success_at,freshness_seconds FROM voice_ragsource ORDER BY name;"
docker compose exec -T redis redis-cli --scan --pattern 'drivee:rag:v1:*'
```

Monitor OpenAI usage/cost in the provider dashboard. `text-embedding-3-small` indexing occurs only on changed content hashes; repeat `index_rag --dry-run` before paid runs. Retrieval cache is bounded in application code to 4 MiB payload estimate, 1,000 keys and 8 KiB/value; it must not be used as source of truth.

## Data lifecycle

Current policy is conservative: completed/cancelled entries remain auditable in PostgreSQL, but repository retrieval filters active documents and time windows. Do not physically delete Event/history/driver data automatically. Before introducing retention cleanup, approve a policy for archived RAG documents, stale embeddings, source runs and expired contexts; limit any future cleanup to RAG-owned tables.

## Domain check

After existing Caddy/production deployment procedure completes:

```sh
curl -fsS https://api.drive-assist.ru/api/health/
```

Use the existing HTTPS/WebSocket checks from `docs/production-deploy.md`; RAG introduces no new public route or port.