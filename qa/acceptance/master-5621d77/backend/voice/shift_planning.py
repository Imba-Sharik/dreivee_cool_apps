"""Choose a starting place and time using information available at the shift clock."""
import csv
import time
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from statistics import median
from zoneinfo import ZoneInfo


@lru_cache(maxsize=1)
def archive_cohorts():
    with Path(__file__).with_name("shift_planning.csv").open(encoding="utf-8", newline="") as source:
        return [(date.fromisoformat(row["completed"]), date.fromisoformat(row["started"]),
                 int(row["hour"]), "Зона " + row["zone"], tuple(map(int, row["hourly_rates"].split())),
                 int(row["typical_orders"]) if row["typical_orders"] else None)
                for row in csv.DictReader(source)]


@lru_cache(maxsize=32)
def archive_slots(cutoff):
    groups = defaultdict(list)
    for completed, started, hour, zone, rates, orders in archive_cohorts():
        if completed < cutoff:
            groups[started.weekday(), zone, hour].append((started, rates, orders))
    slots = []
    for (day, zone, hour), rows in groups.items():
        rates = [rate for _, cohort, _ in rows for rate in cohort]
        if len({row[0] for row in rows}) >= 2 and len(rates) >= 5:
            volumes = {started: orders for started, _, orders in rows if orders is not None}
            typical = median(volumes.values()) if len(volumes) >= 2 else None
            slots.append((day, zone, hour, round(median(rates)), typical))
    return slots


def clock(state):
    shift = state.get("replay")
    now = datetime.fromtimestamp(time.time(), ZoneInfo("Asia/Yakutsk"))
    if not shift or shift["shift_id"] == 0:
        return now.replace(tzinfo=None)
    start = datetime.fromisoformat(shift["start"])
    elapsed = max(0, now.timestamp() - shift["started_at"])
    return min(start + timedelta(seconds=elapsed), datetime.fromisoformat(shift["end"]))


def visible_pickups(state, now):
    counts = Counter()
    created_this_hour = Counter()
    shift = state.get("replay", {})
    if shift.get("shift_id"):
        elapsed = (now - datetime.fromisoformat(shift["start"])).total_seconds()
    else:
        elapsed = now.replace(tzinfo=ZoneInfo("Asia/Yakutsk")).timestamp() - shift.get("started_at", 0)
    hour_start = elapsed - (now.minute * 60 + now.second + now.microsecond / 1e6)
    ids = set(state.get("feed_ids", ())) | set(state.get("notification_ids", ()))
    for key in state.get("visible", ()):
        if key not in ids:
            continue
        area = state["orders"][key].get("pickup_area")
        if area is not None and str(area) != "other":
            name = f"Зона {area}" if str(area).isdigit() else str(area)
            counts[name] += 1
            offset = state["orders"][key].get("created_offset")
            if offset is not None and hour_start <= offset <= elapsed:
                created_this_hour[name] += 1
    return counts, created_this_hour


def choose(slots, weekday, hour, now, counts, today=False):
    candidates = [slot for slot in slots if (weekday is None or slot[0] == weekday)
                  and (hour is None or slot[2] == hour) and (not today or slot[2] >= now.hour)]
    if not candidates:
        return None
    # Prefer immediate, visible demand only among comparable estimates (within 5%).
    peak = max(row[3] for row in candidates)
    close = [row for row in candidates if row[3] >= peak * .95]
    def rank(row):
        day, zone, start, rate, _ = row
        visible = counts[zone] if (day, start) == (now.weekday(), now.hour) else 0
        return visible, rate
    return max(close, key=rank)
