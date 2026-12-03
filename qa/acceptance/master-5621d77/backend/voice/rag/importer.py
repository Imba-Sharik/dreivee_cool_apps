"""Shared validated importer for approved normalized real-event records."""
from __future__ import annotations

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from voice.models import Event

from .core import content_hash
from .models import RagDocument, RagSource


def import_events(source_name, base_url, records):
    source, _ = RagSource.objects.get_or_create(name=source_name, defaults={"base_url": base_url})
    created = changed = skipped = 0
    with transaction.atomic():
        for record in records:
            data = dict(record)
            for field in ("starts_at", "ends_at"):
                if isinstance(data.get(field), str):
                    data[field] = parse_datetime(data[field])
                if field == "starts_at" and (data.get(field) is None or data[field].tzinfo is None):
                    raise ValueError(f"{field} needs explicit timezone")
            if data.get("ends_at") and data["ends_at"] <= data["starts_at"]:
                raise ValueError("ends_at must be after starts_at")
            event, _ = Event.objects.update_or_create(source=source_name, source_event_id=data["source_event_id"], defaults=data)
            digest = content_hash("\n".join(filter(None, (
                data["title"], data.get("venue", ""), data.get("category", ""),
                data["starts_at"].isoformat(), data.get("ends_at").isoformat() if data.get("ends_at") else "",
                data.get("status", "scheduled"),
            ))))
            defaults = {"event": event, "source_url": data["source_url"], "title": data["title"], "body": "",
                        "venue": data.get("venue", ""), "district": data.get("district", ""),
                        "category": data.get("category", ""), "starts_at": data["starts_at"], "ends_at": data.get("ends_at"),
                        "status": "cancelled" if data.get("status") == "cancelled" else "active", "content_hash": digest}
            document, was_created = RagDocument.objects.get_or_create(source=source, source_document_id=data["source_event_id"], defaults=defaults)
            if was_created:
                created += 1
            elif document.content_hash != digest or document.status != defaults["status"]:
                for name, value in defaults.items(): setattr(document, name, value)
                document.version += 1; document.save(); changed += 1
            else:
                skipped += 1
        source.last_success_at = timezone.now()
        if created or changed or (records and source.revision == 0):
            source.revision += 1
        source.save(update_fields=["last_success_at", "revision"])
    return {"created": created, "changed": changed, "skipped": skipped}