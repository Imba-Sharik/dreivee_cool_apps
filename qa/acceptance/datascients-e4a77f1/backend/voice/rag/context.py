"""Persistent compact context without replacing DemoRide state."""
from __future__ import annotations

from typing import Sequence
from uuid import UUID

from django.db import transaction

from .models import DriverShiftContext

MAX_MESSAGES = 6


def get_context(driver_id: str, session_id: UUID) -> DriverShiftContext:
    context, _ = DriverShiftContext.objects.get_or_create(driver_id=str(driver_id), session_id=session_id)
    return context


def update_context(driver_id: str, session_id: UUID, *, expected_revision: int, **changes) -> DriverShiftContext | None:
    allowed = {"active_topic", "selected_district", "selected_event", "selected_order_id", "constraints", "shift_goal", "preferences", "messages"}
    if changes.keys() - allowed:
        raise ValueError("unsupported context fields")
    with transaction.atomic():
        context = DriverShiftContext.objects.select_for_update().filter(driver_id=str(driver_id), session_id=session_id).first()
        if context is None or context.revision != expected_revision:
            return None
        if "messages" in changes:
            changes["messages"] = list(changes["messages"])[-MAX_MESSAGES:]
        for field, value in changes.items():
            setattr(context, field, value)
        context.revision += 1
        context.save(update_fields=[*changes.keys(), "revision", "updated_at"])
        return context


def resolve_reference(context: DriverShiftContext, phrase: str, visible_order_ids: Sequence[str] = ()) -> dict | None:
    normalized = " ".join(phrase.lower().replace("ё", "е").split())
    if "через полчаса" in normalized:
        return {"kind": "forecast", "period": 30, "district": context.selected_district or None}
    if "там выгоднее" in normalized or "поехали туда" in normalized:
        if context.selected_event_id:
            return {"kind": "event", "event_id": context.selected_event_id}
        return {"kind": "district", "district": context.selected_district} if context.selected_district else None
    if "вечером" in normalized:
        return {"kind": "time", "period": "evening"}
    if "ближе к дому" in normalized:
        return {"kind": "home_direction"}
    if "второй" in normalized and len(visible_order_ids) >= 2:
        return {"kind": "order", "order_id": visible_order_ids[1]}
    return None