"""Compare time to a new request after a CSV dropoff, at the replay clock."""
from collections import Counter, defaultdict
from datetime import timedelta
from math import ceil
from statistics import median

from django.db import transaction

from . import replay


def archive_estimates(origin, clock):
    # Exclude the still-open quarter hour: its totals include later orders.
    end = clock.replace(minute=clock.minute // 15 * 15, second=0, microsecond=0)
    with transaction.atomic():
        rows = replay.archive_rows("""
            WITH slots AS (
                SELECT zone, slot_start, orders FROM drivee_data.zone_demand
                WHERE slot_start >= %s AND slot_start < %s
            )
            SELECT d.zone_b AS zone, d.distance_km, sum(s.orders) AS orders
            FROM drivee_data.zone_distances d JOIN slots s ON s.zone = d.zone_b::text
            WHERE d.zone_a = %s AND (SELECT count(DISTINCT slot_start) FROM slots) = 4
            GROUP BY d.zone_b, d.distance_km HAVING sum(s.orders) >= 3
        """, [end - timedelta(hours=1), end, origin])
    return {row["zone"]: (ceil(60 / row["orders"]), ceil(row["distance_km"] * 2)) for row in rows}


def fragment_estimates(dataset, origin, elapsed):
    # A standalone fragment has neither map geometry nor citywide demand.
    # Count each new request once, only after it appeared on screen.
    if not dataset or elapsed < 60:
        return {}
    _, orders, frames, _, notices = dataset
    seen = {key for stamp, entries in frames if stamp <= elapsed for key, _ in entries}
    seen.update(key for stamp, key, *_ in notices if stamp <= elapsed)
    counts = Counter()
    durations = defaultdict(list)
    for key in seen.intersection(orders):
        created, order = orders[key]
        pickup, dropoff = str(order["pickup_area"]), str(order["dropoff_area"])
        if created > elapsed or not pickup.isdecimal():
            continue
        if created >= 0:
            counts[int(pickup)] += 1
        if int(pickup) == origin and dropoff.isdecimal():
            durations[int(dropoff)].append(order["trip_minutes"])
    return {zone: (ceil(elapsed / 60 / count), 0 if zone == origin else ceil(median(durations[zone])))
            for zone, count in counts.items() if count >= 3 and (zone == origin or durations[zone])}


def after_dropoff(shift, area, now):
    insufficient = {"title": "Мало данных для совета о переезде",
                    "detail": "Для сравнения нужны зона высадки, частота заявок и время дороги.",
                    "speech": "Пока мало данных, чтобы советовать переезд."}
    if not str(area).isdecimal():
        return insufficient
    origin = int(area)
    elapsed = max(0, now - shift["started_at"])
    clock = replay.instant(shift["start"]) + timedelta(seconds=elapsed)
    estimates = {}
    if not shift.get("final_session"):
        try:
            estimates = archive_estimates(origin, clock)
        except replay.ArchiveUnavailable:
            pass
    if origin not in estimates or len(estimates) < 2:
        if shift.get("final_session"):
            dataset = replay.final_slice(shift["final_session"])
        else:
            dataset = replay.configured_slice(shift["shift_id"])
        estimates = fragment_estimates(dataset, origin, elapsed)
    if origin not in estimates or len(estimates) < 2:
        return insufficient
    local, _ = estimates[origin]
    target = min(estimates, key=lambda z: (sum(estimates[z]), z != origin, estimates[z][1], z))
    if target == origin:
        return {"title": f"Лучше остаться в зоне {origin}",
                "detail": f"Следующая заявка здесь ожидается примерно через {local} мин. С учётом дороги переезд займёт не меньше времени.",
                "speech": f"Останься в зоне {origin}. С учётом дороги здесь быстрее."}
    wait, travel = estimates[target]
    return {"title": f"Лучше переехать в зону {target}", "zone": target,
            "detail": f"В зоне {origin} до новой заявки около {local} мин. До зоны {target} ехать {travel} мин, там ожидание около {wait} мин.",
            "speech": f"Рекомендую зону {target}. С учётом дороги следующая заявка ожидается раньше."}
