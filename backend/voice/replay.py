"""Read a locally mounted case slice and project the feed at the replay clock."""
import csv
import json
import os
import time
from bisect import bisect_right
from datetime import datetime, timedelta
from functools import lru_cache
from math import ceil
from pathlib import Path

from django.db import connection, DatabaseError
from rest_framework.exceptions import APIException

from .history import HistoryUnavailable, replay_frames
from .demo_ride import ORDERS
from . import order_scoring, work_area


NOTIFICATION_LIFETIME = 15
DEMO_ARRIVAL_NAMES = ("Алина", "Михаил", "Екатерина", "Роман", "Вера", "Илья", "Дарья", "Максим")


def instant(value):
    return datetime.fromisoformat(value)


class ArchiveUnavailable(APIException):
    status_code = 503
    default_detail = "Архив смен временно недоступен."


def archive_rows(query, parameters):
    try:
        with connection.cursor() as cursor:
            cursor.execute(query, parameters)
            columns = [column[0] for column in cursor.description]
            return [dict(zip(columns, row)) for row in cursor.fetchall()]
    except DatabaseError as exc:
        raise ArchiveUnavailable() from exc


def archive_shift(shift_id):
    rows = archive_rows("""
        SELECT shift_id, driver_id, shift_start, shift_end, rides, earnings
        FROM drivee_data.shifts WHERE shift_id = %s
    """, [shift_id])
    if not rows:
        return None
    row = rows[0]
    start = row.pop("shift_start")
    finish = row.pop("shift_end")
    return {**row, "start": start.isoformat(" "), "end": finish.isoformat(" "),
            "preview_end": min(finish, start + timedelta(minutes=10)).isoformat(" ")}


def replay_order(row):
    key = str(row["order_id"])
    fare = int(row["passenger_price"])
    suggested = int(row["recommended_price"] or fare)
    return {
        "id": key, "passenger": f"Заказ №{key}", "pickup": f'Зона {row["from_zone"]}',
        "destination": f'Зона {row["to_zone"]}', "meeting": f'Подача в зоне {row["from_zone"]}',
        "pickup_area": row["from_zone"], "dropoff_area": row["to_zone"],
        "pickup_point": None, "dropoff_point": None,
        "fare": fare, "suggested_fare": suggested,
        "counter_limit": order_scoring.counter_limit(fare, suggested), "trip_minutes": max(1, ceil(int(row["trip_duration_s"]) / 60)),
    }


@lru_cache(maxsize=2)
def archive_slice(shift_id, start_text, end_text):
    start, end = instant(start_text), instant(end_text)
    try:
        frames = replay_frames(shift_id, start, end)
    except HistoryUnavailable as exc:
        raise ArchiveUnavailable("Не удалось прочитать снимки ленты. Попробуйте ещё раз.") from exc
    rows = archive_rows("""
        SELECT sent_ts, order_id, pickup_m, price FROM drivee_data.smart_notifications
        WHERE shift_id = %s AND sent_ts >= %s AND sent_ts < %s ORDER BY sent_ts, order_id
    """, [shift_id, start, end])
    notices = [((row["sent_ts"] - start).total_seconds(), str(row["order_id"]), row["pickup_m"], row["price"]) for row in rows]
    ids = {int(key) for _, pairs in frames for key, _ in pairs}
    ids.update(row["order_id"] for row in rows)
    orders = {}
    if ids:
        for row in archive_rows("""
            SELECT order_id, created_ts, from_zone, to_zone, passenger_price, recommended_price, trip_duration_s
            FROM drivee_data.orders WHERE order_id = ANY(%s)
        """, [sorted(ids)]):
            orders[str(row["order_id"])] = ((row["created_ts"] - start).total_seconds(), replay_order(row))
    meta = {"shift_id": shift_id, "start": start_text, "end": end_text}
    return meta, orders, frames, [stamp for stamp, _ in frames], notices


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
        orders[key] = (seconds(row["created_ts"]), replay_order(row))
    frames = []
    for row in rows("feed_snapshots.csv"):
        ids = row["order_ids"].split(";") if row["order_ids"] else []
        distances = row["pickup_m"].split(";") if row["pickup_m"] else []
        frames.append((seconds(row["ts"]), tuple((key, int(distance)) for key, distance in zip(ids, distances, strict=True))))
    frames.sort(key=lambda frame: frame[0])
    notifications = sorted((seconds(row["sent_ts"]), row["order_id"], int(row["pickup_m"]), int(row["price"]))
                           for row in rows("smart_notifications.csv"))
    return metadata, orders, frames, [frame[0] for frame in frames], notifications


@lru_cache(maxsize=32)
def _metadata(manifest, mtime):
    meta = json.loads(manifest.read_text(encoding="utf-8"))
    return {key: meta[key] for key in ("shift_id", "start", "end")}


def shift_catalog():
    """Mounted slices can extend or replace the small, bundled case samples."""
    sources = {}
    roots = [Path(__file__).with_name("shift_samples")]
    directory = os.getenv("DRIVEE_REPLAY_DIR", "").strip()
    if directory:
        roots.append(Path(directory))
    for root in roots:
        for manifest in [*sorted(root.glob("*/sample.json")), root / "sample.json"]:
            if not manifest.is_file():
                continue
            meta = _metadata(manifest, manifest.stat().st_mtime_ns)
            sources[int(meta["shift_id"])] = (manifest.parent, meta)
    return sources


def configured_slice(shift_id):
    entry = shift_catalog().get(shift_id)
    return load(entry[0]) if entry else None


@lru_cache(maxsize=2)
def final_slice(session):
    from .models import FinalReplay

    metadata, orders, frames, notices = FinalReplay.objects.values_list("timeline", flat=True).get(pk=session)
    return metadata, orders, frames, [stamp for stamp, _ in frames], notices


# Additional passengers reuse local routes from the demo map.
DEMO_FEED_ORDERS = {
    "104": dict(passenger="Марина", pickup="ТЦ «Туймаада», боковой вход", destination="Площадь Ленина",
                pickup_area="Центр", dropoff_area="Центр", pickup_point=ORDERS["market"]["pickup_point"],
                dropoff_point=ORDERS["market"]["dropoff_point"], pickup_m=1300, pickup_minutes=5,
                trip_minutes=10, fare=410, counter_limit=460, meeting="У бокового входа в торговый центр"),
    "105": dict(passenger="Алексей", pickup="Театральная касса", destination="Автовокзал, главный вход",
                pickup_area="Октябрьский", dropoff_area="Октябрьский", pickup_point=ORDERS["theatre"]["pickup_point"],
                dropoff_point=ORDERS["theatre"]["dropoff_point"], pickup_m=2300, pickup_minutes=6,
                trip_minutes=16, fare=580, counter_limit=640, meeting="У театральной кассы"),
    "106": dict(passenger="Саша", pickup="Остановка в центре", destination="Площадь Ленина",
                pickup_area="Центр", dropoff_area="Центр", pickup_point=(129.736975, 62.032084),
                dropoff_point=ORDERS["market"]["dropoff_point"], pickup_m=750, pickup_minutes=3,
                trip_minutes=11, fare=390, counter_limit=440, meeting="У остановочного павильона"),
    "107": dict(passenger="Виктор", pickup="Перекрёсток на проспекте", destination="Автовокзал",
                pickup_area="Центр", dropoff_area="Октябрьский", pickup_point=(129.732908, 62.028211),
                dropoff_point=ORDERS["theatre"]["dropoff_point"], pickup_m=1100, pickup_minutes=4,
                trip_minutes=15, fare=540, counter_limit=590, meeting="У перехода на углу проспекта"),
}

for order_id, passenger, route, pickup_m, pickup_minutes, trip_minutes, fare, counter_limit in (
    ("108", "Елена", "market", 2800, 8, 12, 420, 470),
    ("109", "Дмитрий", "theatre", 3100, 9, 18, 490, 550),
    ("110", "Ольга", "market", 3300, 9, 12, 450, 500),
    ("111", "Павел", "theatre", 3600, 10, 17, 510, 570),
    ("112", "Наталья", "market", 2900, 8, 11, 430, 480),
    ("113", "Сергей", "theatre", 3800, 11, 19, 520, 580),
    ("114", "Ирина", "market", 2600, 7, 12, 410, 460),
    ("115", "Максим", "theatre", 3500, 10, 18, 500, 560),
    ("116", "Татьяна", "market", 3400, 10, 13, 460, 510),
    ("117", "Артём", "theatre", 4000, 12, 20, 530, 590),
    ("118", "Юлия", "market", 3000, 8, 12, 440, 490),
    ("119", "Роман", "theatre", 3200, 9, 17, 480, 540),
    ("120", "Дарья", "market", 2700, 8, 11, 415, 465),
    ("121", "Никита", "theatre", 3700, 11, 18, 505, 565),
):
    DEMO_FEED_ORDERS[order_id] = dict(
        ORDERS[route], passenger=passenger, pickup_m=pickup_m, pickup_minutes=pickup_minutes,
        trip_minutes=trip_minutes, fare=fare, counter_limit=counter_limit,
    )


def demo_timeline(replay, elapsed):
    tick = int(elapsed // 20)
    cycle = tick * 20
    orders = {key: (0, {**item, "id": key, "suggested_fare": item["counter_limit"]})
              for key, item in (ORDERS | DEMO_FEED_ORDERS).items()}
    feed = [("market", 1200), ("theatre", 2400), *((key, item["pickup_m"]) for key, item in DEMO_FEED_ORDERS.items())]
    # Simulate updated pickup distances while retaining each order's identity and price.
    if tick:
        feed = [(key, max(100, distance + ((tick + position) % 5 - 2) * 120))
                for position, (key, distance) in enumerate(feed)]
    arrivals = []
    for sequence in range(tick, max(0, tick - 4), -1):
        key = str(200 + sequence)
        template = DEMO_FEED_ORDERS[str(104 + (sequence - 1) % len(DEMO_FEED_ORDERS))]
        fare = template["fare"] + 30
        order = {**template, "id": key, "passenger": DEMO_ARRIVAL_NAMES[(sequence - 1) % len(DEMO_ARRIVAL_NAMES)],
                 "fare": fare, "suggested_fare": template["counter_limit"] + 30,
                 "counter_limit": template["counter_limit"] + 30}
        orders[key] = (sequence * 20, order)
        arrivals.append((key, order["pickup_m"]))
    feed = (arrivals + feed)[:20]
    arrival = 0 if not cycle else cycle + 5
    candidates = {key: {**orders[key][1], "pickup_m": distance} for key, distance in feed}
    ranked = order_scoring.ranked_offers(candidates, candidates, {}, work_area.DRIVER_START)
    eligible = {key for key, _, _ in ranked}
    newest = arrivals[0][0] if arrivals else None
    key = newest if newest in eligible else ranked[tick % len(ranked)][0]
    notices = [(arrival, key, candidates[key]["pickup_m"], candidates[key]["fare"])]
    # At a cycle boundary the previous notification has just expired.
    return replay, orders, [(cycle, feed)], [cycle], notices


def demo_clock(now):
    start = datetime.fromtimestamp(now)
    return {"shift_id": 0, "start": start.isoformat(" ", timespec="seconds"),
            "end": (start + timedelta(days=1)).isoformat(" ", timespec="seconds"), "started_at": now}


def event_clock(state, now):
    """Resolve relative event dates against the displayed CSV shift clock."""
    shift = state.get("replay")
    if not shift or not shift["shift_id"]:
        return now
    elapsed = timedelta(seconds=max(0, now.timestamp() - shift["started_at"]))
    clock = min(instant(shift["start"]) + elapsed, instant(shift["end"]))
    return clock if clock.tzinfo else clock.replace(tzinfo=now.tzinfo)


def advance_manual_feed(state, now):
    shift = state.get("replay", {})
    if "manual_feed_at" in shift:
        shift["manual_feed_at"] = max(0, now - shift["started_at"])
    refresh(state, now)


def refresh(state, now=None):
    replay = state.get("replay")
    if not replay:
        return
    now = time.time() if now is None else now
    elapsed = max(0, now - replay["started_at"])
    demo = replay["shift_id"] == 0
    if replay.get("final_session"):
        dataset = final_slice(replay["final_session"])
    elif replay.get("archive"):
        dataset = archive_slice(replay["shift_id"], replay["start"], replay["end"])
    else:
        dataset = demo_timeline(replay, elapsed) if demo else configured_slice(replay["shift_id"])
    if dataset is None:
        state.update(visible=[], notification_ids=[], feed_ids=[])
        return
    metadata, orders, frames, frame_times, notices = dataset
    duration = (instant(metadata["end"]) - instant(metadata["start"])).total_seconds()
    ended = not demo and elapsed >= duration
    manual_feed_at = replay.get("manual_feed_at")
    index = bisect_right(frame_times, elapsed if manual_feed_at is None else min(manual_feed_at, elapsed)) - 1
    if manual_feed_at == 0 and (index < 0 or not frames[index][1]):
        # A new shift can start before its first populated feed snapshot.
        for first, (timestamp, entries) in enumerate(frames):
            if timestamp > elapsed:
                break
            if entries:
                index = first
                break
    hidden = set(state.get("replay_hidden", ()))
    visible = []
    notification_ids = []
    feed_ids = []
    details = {}

    def add(key, distance, smart_price=None, expires_at=None):
        if key in details or key in hidden or key not in orders or orders[key][0] > elapsed:
            return
        record = orders[key][1]
        order = {**record, "pickup_m": distance, "pickup_minutes": record.get("pickup_minutes", max(1, ceil(distance / 333)))}
        if smart_price is not None:
            order["fare"] = smart_price
            if not demo:
                order["counter_limit"] = order_scoring.counter_limit(smart_price, order["suggested_fare"])
            order["notification_expires_at_ms"] = expires_at
            notification_ids.append(key)
        order["suggested_fare"] = max(order["fare"], order["suggested_fare"])
        details[key] = order
        visible.append(key)

    if not ended:
        for sent, key, distance, price in reversed(notices):
            if sent <= elapsed < sent + NOTIFICATION_LIFETIME:
                add(key, distance, price, round((replay["started_at"] + sent + NOTIFICATION_LIFETIME) * 1000))
    if index >= 0:
        if demo or manual_feed_at is not None or ((replay.get("final_session") or replay.get("snapshot_feed")) and not ended):
            for key, distance in frames[index][1]:
                if key in hidden or key not in orders or orders[key][0] > elapsed:
                    continue
                feed_ids.append(key)
                notice_deadline = details.get(key, {}).get("notification_expires_at_ms")
                if notice_deadline is not None:
                    # A smart notification for a pinned row uses the terms shown in the feed.
                    record = orders[key][1]
                    details[key] = {**record, "pickup_m": distance,
                                    "pickup_minutes": record.get("pickup_minutes", max(1, ceil(distance / 333))),
                                    "suggested_fare": max(record["fare"], record["suggested_fare"]),
                                    "notification_expires_at_ms": notice_deadline}
                else:
                    add(key, distance)
        elif not ended:
            starts = {}
            present = {key for key, _ in frames[index][1]}
            for i in range(index, -1, -1):
                timestamp, entries = frames[i]
                present.intersection_update(key for key, _ in entries)
                if not present:
                    break
                for key in present:
                    starts[key] = max(0, timestamp)
                if timestamp <= elapsed - NOTIFICATION_LIFETIME:
                    break
            for key, distance in frames[index][1]:
                if key in hidden or key not in orders:
                    continue
                appeared = max(starts[key], orders[key][0])
                if elapsed >= appeared + NOTIFICATION_LIFETIME:
                    continue
                feed_ids.append(key)
                if key in details:
                    continue
                add(key, distance)
                if key in details:
                    start_ms = round((replay["started_at"] + appeared) * 1000)
                    details[key].update(feed_started_at_ms=start_ms,
                                        feed_expires_at_ms=start_ms + NOTIFICATION_LIFETIME * 1000)
    # An opened fare sheet reserves this occurrence, even after the CSV feed moves.
    if demo or manual_feed_at is not None:
        # Stationary feeds do not reserve timed card occurrences.
        state.pop("fare_reservations", None)
    for key, saved in state.get("fare_reservations", {}).items():
        item = saved["item"]
        deadline = item.get("notification_expires_at_ms") or item["feed_expires_at_ms"]
        if key in hidden or ("fare_paused_at_ms" not in item and now * 1000 >= deadline):
            continue
        if key not in visible:
            visible.insert(0, key)
        details[key] = item.copy()
        if "notification_expires_at_ms" in item and key not in notification_ids:
            notification_ids.append(key)
        if "notification_expires_at_ms" not in item and key in notification_ids:
            notification_ids.remove(key)
    # Keep the accepted route and submitted offer readable after the feed moves.
    previous = state.get("orders", {})
    submitted = (state.get("earnings", {}).get("offer") or {}).get("order")
    for key in (state.get("order"), submitted):
        if key in previous:
            details[key] = previous[key]
    state.update(orders=details, visible=visible, notification_ids=notification_ids, feed_ids=feed_ids, replay_ended=ended)
    if state["stage"] == "offer" and state.get("focus") not in visible:
        state["focus"] = None
