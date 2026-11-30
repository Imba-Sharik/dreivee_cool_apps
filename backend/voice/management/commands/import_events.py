import json
from pathlib import Path

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils.dateparse import parse_datetime

from voice.models import Event


class Command(BaseCommand):
    help = "Import a normalized JSON array of Yakutsk events for one source."

    def add_arguments(self, parser):
        parser.add_argument("file", type=Path)
        parser.add_argument("--source", required=True)

    def handle(self, *args, **options):
        try:
            records = json.loads(options["file"].read_text(encoding="utf-8-sig"))
        except (OSError, ValueError) as exc:
            raise CommandError(f"Cannot read event JSON: {exc}") from exc
        if not isinstance(records, list):
            raise CommandError("Expected a JSON array of events.")

        fields = {field.name for field in Event._meta.fields} - {"id", "source", "updated_at"}
        seen = set()
        with transaction.atomic():
            for row, record in enumerate(records, 1):
                if not isinstance(record, dict) or record.keys() - fields:
                    raise CommandError(f"Row {row}: expected an event object with known fields.")
                event = Event(source=options["source"], **record)
                try:
                    for field in ("starts_at", "ends_at"):
                        value = getattr(event, field)
                        if field == "ends_at" and value is None:
                            continue
                        parsed = parse_datetime(value) if isinstance(value, str) else None
                        if parsed is None or parsed.utcoffset() is None:
                            raise ValueError(f"{field} must be ISO 8601 with a timezone offset.")
                        setattr(event, field, parsed)
                    event.full_clean(validate_unique=False, validate_constraints=False)
                    if event.ends_at is not None and event.ends_at <= event.starts_at:
                        raise ValueError("ends_at must be later than starts_at.")
                    if (event.latitude is None) != (event.longitude is None):
                        raise ValueError("latitude and longitude must be supplied together.")
                    if event.latitude is not None and not (
                        -90 <= event.latitude <= 90 and -180 <= event.longitude <= 180
                    ):
                        raise ValueError("Coordinates are outside valid bounds.")
                    if event.source_event_id in seen:
                        raise ValueError("Duplicate source_event_id in the input file.")
                    seen.add(event.source_event_id)
                    Event.objects.update_or_create(
                        source=event.source,
                        source_event_id=event.source_event_id,
                        defaults={field: getattr(event, field) for field in fields - {"source_event_id"}},
                    )
                except (ValidationError, ValueError) as exc:
                    raise CommandError(f"Row {row}: {exc}") from exc
        self.stdout.write(f"Imported {len(records)} events.")
