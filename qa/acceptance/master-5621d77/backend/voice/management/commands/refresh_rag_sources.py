"""One-shot source refresh for an external scheduler; never starts a daemon."""
from datetime import timedelta

from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.conf import settings
from django.utils import timezone
from redis import Redis

from voice.rag.cache import RagCache
from voice.rag.models import RagSource


class Command(BaseCommand):
    help = "Refresh due RAG sources once; invoke from an approved external scheduler."

    def add_arguments(self, parser):
        parser.add_argument("--limit", type=int, default=2)
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **options):
        now = timezone.now()
        sources = [source for source in RagSource.objects.filter(enabled=True).order_by("name")
                   if source.last_success_at is None or source.last_success_at + timedelta(seconds=source.freshness_seconds) <= now]
        for source in sources[:options["limit"]]:
            cache = RagCache(Redis.from_url(settings.REDIS_URL, socket_connect_timeout=0.2, socket_timeout=0.2))
            token = cache.acquire(f"refresh:{source.name}")
            if token is None:
                self.stdout.write(f"{source.name}: locked")
                continue
            try:
                if options["dry_run"]:
                    self.stdout.write(f"{source.name}: due")
                else:
                    call_command("sync_rag_events", source=source.name)
            finally:
                cache.release(f"refresh:{source.name}", token)