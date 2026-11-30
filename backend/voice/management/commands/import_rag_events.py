import json
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from voice.rag.importer import import_events


class Command(BaseCommand):
    help = "Import reviewed normalized real events into Event and RagDocument together."

    def add_arguments(self, parser):
        parser.add_argument("file", type=Path)
        parser.add_argument("--source", required=True)
        parser.add_argument("--base-url", required=True)
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **options):
        try:
            records = json.loads(options["file"].read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise CommandError(str(exc)) from exc
        if not isinstance(records, list): raise CommandError("Expected JSON list")
        if options["dry_run"]:
            self.stdout.write(f"Would import {len(records)} reviewed records."); return
        self.stdout.write(str(import_events(options["source"], options["base_url"], records)))