"""Manual, safe source synchronization. No scheduler is installed."""
import asyncio
from datetime import datetime, timezone

from django.core.management.base import BaseCommand, CommandError
from voice.rag.models import RagSource, RagSourceRun, RagSourceVersion
from voice.rag.sakha_theatre import SakhaTheatreAdapter
from voice.rag.ysia_winter import YsiaWinter2026Adapter
from voice.rag.importer import import_events
from voice.rag.sources import FetchResponse

ADAPTERS = {"sakha_theatre": SakhaTheatreAdapter, "ysia_winter_yakutia_2026": YsiaWinter2026Adapter}


class Command(BaseCommand):
    help = "Manually synchronize reviewed RAG event sources; no background scheduler."

    def add_arguments(self, parser):
        parser.add_argument("--source", choices=sorted(ADAPTERS))
        parser.add_argument("--limit", type=int, default=100)
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **options):
        if options["limit"] < 1: raise CommandError("--limit must be positive")
        names = [options["source"]] if options["source"] else sorted(ADAPTERS)
        for name in names:
            adapter = ADAPTERS[name](); source, _ = RagSource.objects.get_or_create(name=name, defaults={"base_url": adapter.url})
            run = RagSourceRun.objects.create(source=source, status=RagSourceRun.Status.FAILED)
            try:
                previous = FetchResponse(source.base_url, 200, b"", source.etag or None, source.last_modified, "")
                response = asyncio.run(adapter.fetch(previous))
                if response.status == 304:
                    run.status, run.finished_at = RagSourceRun.Status.NOT_MODIFIED, datetime.now(timezone.utc)
                    source.last_success_at = run.finished_at; source.save(update_fields=["last_success_at"])
                    run.save(update_fields=["status", "finished_at"]); self.stdout.write(f"{name}: not modified"); continue
                records = adapter.normalize(response)[:options["limit"]]
                if options["dry_run"]:
                    run.status, run.fetched, run.finished_at = RagSourceRun.Status.OK, len(records), datetime.now(timezone.utc)
                    run.save(update_fields=["status", "fetched", "finished_at"]); self.stdout.write(f"{name}: would process {len(records)} records"); continue
                imported = import_events(name, adapter.url, records)
                source.refresh_from_db()
                RagSourceVersion.objects.get_or_create(source=source, revision=source.revision,
                    defaults={"content_hash": response.content_hash, "fetched_at": source.last_success_at})
                run.status, run.fetched, run.created, run.changed, run.skipped, run.finished_at = RagSourceRun.Status.OK, len(records), imported["created"], imported["changed"], imported["skipped"], datetime.now(timezone.utc)
            except Exception as exc:
                run.status, run.detail, run.finished_at = RagSourceRun.Status.FAILED, str(exc)[:500], datetime.now(timezone.utc)
            run.save(); self.stdout.write(f"{name}: {run.status}, fetched={run.fetched}, created={run.created}, changed={run.changed}, skipped={run.skipped}")