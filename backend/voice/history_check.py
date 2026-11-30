"""Read-only checks against the running database and mounted feed. Not a Django TestCase."""

import json
import os
import threading
from datetime import datetime

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.db import connection  # noqa: E402

from voice.demo_api import run_demo  # noqa: E402
from voice.history import (  # noqa: E402
    bid_stats,
    driver_earnings,
    driver_orders,
    driver_shifts,
    driver_summary,
    feed_between,
    last_snapshot,
    notification_stats,
    query_count,
    reply_for_driver,
    reset_query_count,
    zone_demand,
    zone_distance,
)
from uuid import uuid4  # noqa: E402


def _sql(text, params=()):
    with connection.cursor() as cursor:
        cursor.execute(text, params)
        return cursor.fetchone()[0]


def main():
    report = {}
    report["rows"] = _sql(
        """
        SELECT (SELECT count(*) FROM drivee_data.orders)
             + (SELECT count(*) FROM drivee_data.shifts)
             + (SELECT count(*) FROM drivee_data.bids)
             + (SELECT count(*) FROM drivee_data.smart_notifications)
             + (SELECT count(*) FROM drivee_data.zone_demand)
             + (SELECT count(*) FROM drivee_data.zone_distances)
        """
    )
    report["redis_keys_not_checked_here"] = True
    normal = driver_earnings(250)
    active = driver_earnings(1291)
    rare = driver_shifts(108)
    missing = driver_earnings(32000)
    empty = driver_earnings(250, datetime(2025, 12, 1, 0, 0), datetime(2025, 12, 1, 0, 0))
    report["normal_250"] = {key: normal["data"][key] for key in ("found", "earnings", "rides", "shifts", "shifts_without_rides")}
    report["active_1291_earnings"] = active["data"]["earnings"]
    report["rare_108_shifts"] = len(rare["data"]["shifts"])
    report["missing_found"] = missing["data"]["found"]
    report["empty_period"] = empty["data"].get("empty_period")
    report["bids_709"] = bid_stats(709, datetime(2025, 12, 1), datetime(2025, 12, 2))["data"]["found"]
    report["notes_709"] = notification_stats(709, datetime(2025, 12, 1), datetime(2025, 12, 2))["data"]["found"]
    report["orders_250"] = driver_orders(250, datetime(2025, 12, 1), datetime(2025, 12, 2))["data"]["found"]
    zero_id = _sql(
        """
        SELECT driver_id FROM drivee_data.shifts
        GROUP BY driver_id
        HAVING coalesce(sum(earnings), 0) = 0
        LIMIT 1
        """
    )
    report["zero_earnings"] = driver_earnings(zero_id)["data"] if zero_id else None
    report["demand_other"] = zone_demand("other", datetime(2025, 12, 1), datetime(2025, 12, 2))["data"]
    report["distance"] = zone_distance(1, 2)["data"]
    report["distance_missing"] = zone_distance(1, 99)["data"]["found"]
    reset_query_count()
    summary = driver_summary(250)
    report["summary_queries"] = summary["queries"]
    report["summary_bytes"] = summary["context_bytes"]
    report["summary_queries_counter"] = query_count()
    answer = reply_for_driver("мой заработок", 250)
    report["answer"] = answer["text"]
    report["answer_queries"] = answer["queries"]
    report["answer_bytes"] = answer["context_bytes"]
    snap = last_snapshot(709, datetime(2025, 12, 1), datetime(2025, 12, 2))
    report["snapshot_found"] = snap["data"].get("found")
    report["snapshot_zone"] = snap["data"].get("driver_zone")
    report["snapshot_orders"] = snap["data"].get("orders_in_snapshot")
    report["snapshot_missing"] = last_snapshot(2000, datetime(2025, 12, 1), datetime(2025, 12, 2))["data"].get("found")
    crossed = feed_between(datetime(2025, 12, 1, 23, 50), datetime(2025, 12, 2, 0, 10), cap=5)
    report["midnight_rows"] = crossed["data"].get("rows")
    errors = []

    def worker():
        try:
            last_snapshot(709, datetime(2025, 12, 1), datetime(2025, 12, 2))
        except Exception as exc:
            errors.append(exc.__class__.__name__)

    threads = [threading.Thread(target=worker) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    report["concurrent_errors"] = errors
    session = uuid4()
    demo = run_demo(
        {"session": session, "request_id": uuid4(), "revision": 0},
        transcript="какой заказ лучше",
    )
    report["demo_answer"] = demo["answer"]
    historical = run_demo(
        {"session": uuid4(), "request_id": uuid4(), "revision": 0, "driver_id": 250},
        transcript="мой заработок",
    )
    report["historical_answer"] = historical["answer"]
    print(json.dumps(report, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
