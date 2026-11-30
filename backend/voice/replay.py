"""Read a locally mounted case slice and project the feed at the replay clock."""
import csv
import json
import os
import time
from bisect import bisect_right
from datetime import datetime
from functools import lru_cache
from math import ceil
from pathlib import Path


NOTIFICATION_LIFETIME = 8


def instant(value):
    return datetime.fromisoformat(value)


@lru_cache(maxsize=2)
def load(folder):
    root = Path(folder)
    metadata = json.loads((root / "sample.json").read_text(encoding="utf-8"))
    start = instant(metadata["start"])

    def seconds(value):
        return (instant(value) - start).total_seconds()

    def rows(name):
        with (root / name).open(encoding="utf-8-sig", newline="") as file:
            yield from csv.DictReader(file)

    orders = {}
    for row in rows("orders.csv"):
        key = row["order_id"]
        order = {
            "id": key, "passenger": f"Заказ №{key}", "pickup": f'Зона {row["from_zone"]}',
            "destination": f'Зона {row["to_zone"]}', "meeting": f'Подача в зоне {row["from_zone"]}',
            "pickup_area": row["from_zone"], "dropoff_area": row["to_zone"],
            "pickup_point": None, "dropoff_point": None,
            "fare": int(row["passenger_price"]), "suggested_fare": int(row["recommended_price"]),
            "counter_limit": 100000, "trip_minutes": max(1, ceil(int(row["trip_duration_s"]) / 60)),
        }
        orders[key] = (seconds(row["created_ts"]), order)
    frames = []
    for row in rows("feed_snapshots.csv"):
        ids = row["order_ids"].split(";") if row["order_ids"] else []
        distances = row["pickup_m"].split(";") if row["pickup_m"] else []
        frames.append((seconds(row["ts"]), tuple((key, int(distance)) for key, distance in zip(ids, distances, strict=True))))
    frames.sort(key=lambda frame: frame[0])
    notifications = sorted((seconds(row["sent_ts"]), row["order_id"], int(row["pickup_m"]), int(row["price"]))
                           for row in rows("smart_notifications.csv"))
    return metadata, orders, frames, [frame[0] for frame in frames], notifications


def configured_slice():
    directory = os.getenv("DRIVEE_REPLAY_DIR", "").strip()
    return load(directory) if directory else None


def refresh(state, now=None):
    replay = state.get("replay")
    if not replay:
        return
    dataset = configured_slice()
    if dataset is None:
        state.update(visible=[], notification_ids=[])
        return
    metadata, orders, frames, frame_times, notices = dataset
    elapsed = max(0, (time.time() if now is None else now) - replay["started_at"])
    ended = elapsed >= (instant(metadata["end"]) - instant(metadata["start"])).total_seconds()
    index = bisect_right(frame_times, elapsed) - 1
    hidden = set(state.get("replay_hidden", ()))
    visible = []
    notification_ids = []
    details = {}

    def add(key, distance, smart_price=None):
        if key in details or key in hidden or key not in orders or orders[key][0] > elapsed:
            return
        order = {**orders[key][1], "pickup_m": distance, "pickup_minutes": max(1, ceil(distance / 333))}
        if smart_price is not None:
            order["fare"] = smart_price
            notification_ids.append(key)
        order["suggested_fare"] = max(order["fare"], order["suggested_fare"])
        details[key] = order
        visible.append(key)

    if not ended:
        for sent, key, distance, price in reversed(notices):
            if sent <= elapsed < sent + NOTIFICATION_LIFETIME:
                add(key, distance, price)
        if index >= 0:
            for key, distance in frames[index][1]:
                add(key, distance)
    # Keep the accepted route and submitted offer readable after the feed moves.
    previous = state.get("orders", {})
    submitted = (state.get("earnings", {}).get("offer") or {}).get("order")
    for key in (state.get("order"), submitted):
        if key in previous:
            details[key] = previous[key]
    state.update(orders=details, visible=visible, notification_ids=notification_ids, replay_ended=ended)
    if state["stage"] == "offer" and state.get("focus") not in visible:
        state["focus"] = None
