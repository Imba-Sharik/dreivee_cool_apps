"""One read-only, independent-date sample using the real Parquet reader and scorer."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import random
import sqlite3
import subprocess
import sys
import time
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from statistics import median, mean

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "data"))
from voice.order_scoring import counter_limit, ranked_offers  # noqa: E402
from feed_snapshots_reader import FeedSnapshots  # noqa: E402
from reader_smoke import _working_set  # noqa: E402

DAY = "2025-12-02"
SEED = 20261202
KNOWN_EXP01 = {"34176", "65266", "70736"}
PICKUP_SPEED = 333
FEATURE_COLUMNS = ("order_id", "created_ts", "passenger_price", "recommended_price", "trip_duration_s")


def choose_shift() -> tuple[dict, list[str]]:
    index_path = ROOT / "data" / "experiments" / "out" / "read_speed" / "rowgroups.sqlite"
    connection = sqlite3.connect(f"{index_path.resolve().as_uri()}?mode=ro", uri=True)
    try:
        connection.execute("PRAGMA query_only=ON")
        connection.execute("PRAGMA mmap_size=0")
        connection.execute("PRAGMA cache_size=-256")
        indexed = {str(row[0]) for row in connection.execute(
            "SELECT DISTINCT shift_group.shift_id FROM shift_group JOIN files USING(file_id) WHERE files.name=?",
            (f"{DAY}.parquet",),
        )}
    finally:
        connection.close()
    eligible = []
    with (ROOT / "data" / "shifts.csv").open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle)
        header = next(reader)
        index = {name: header.index(name) for name in ("shift_id", "shift_start", "shift_end")}
        for row in reader:
            shift_id = row[index["shift_id"]]
            if shift_id not in indexed or shift_id in KNOWN_EXP01:
                continue
            start = datetime.strptime(row[index["shift_start"]], "%Y-%m-%d %H:%M:%S")
            end = datetime.strptime(row[index["shift_end"]], "%Y-%m-%d %H:%M:%S")
            if start.date().isoformat() == DAY and end - start >= timedelta(minutes=10):
                eligible.append({"shift_id": shift_id, "start": start, "end": end})
    eligible.sort(key=lambda row: int(row["shift_id"]))
    if not eligible:
        raise RuntimeError(f"No indexed 10-minute shifts found on {DAY}")
    chosen = random.Random(SEED).choice(eligible)
    chosen["window_end"] = min(chosen["end"], chosen["start"] + timedelta(minutes=10))
    return chosen, [row["shift_id"] for row in eligible]


def load_safe_order_features(target_ids: set[str]) -> tuple[dict[str, dict], dict]:
    path = ROOT / "data" / "orders.csv"
    found: dict[str, dict] = {}
    scanned = 0
    started = time.perf_counter()
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle)
        header = next(reader)
        columns = {name: header.index(name) for name in FEATURE_COLUMNS}
        for row in reader:
            scanned += 1
            key = row[columns["order_id"]]
            if key not in target_ids or key in found:
                continue
            fare = int(row[columns["passenger_price"]])
            suggested_text = row[columns["recommended_price"]]
            suggested = int(suggested_text) if suggested_text else fare
            duration = int(row[columns["trip_duration_s"]])
            found[key] = {
                "created_ts": row[columns["created_ts"]],
                "fare": fare,
                "counter_limit": counter_limit(fare, suggested),
                "trip_minutes": max(1, math.ceil(duration / 60)),
            }
            if len(found) == len(target_ids):
                break
    return found, {"orders_file_bytes": path.stat().st_size, "rows_scanned": scanned,
        "target_ids": len(target_ids), "matching_rows": len(found),
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 3),
        "scan_stopped_early": len(found) == len(target_ids),
        "projected_columns": list(FEATURE_COLUMNS),
        "outcome_columns_accessed": []}


def run(run_id: str) -> dict:
    started = time.perf_counter()
    user_before = time.process_time()
    _, peak_ws = _working_set()
    sample, eligible_ids = choose_shift()
    feed_rows = []
    target_ids: set[str] = set()
    reader_stats = {}
    with FeedSnapshots(file_cache=1, candidate_limit=1344) as reader:
        for batch in reader.shift_window(int(sample["shift_id"]), sample["start"], sample["window_end"]):
            data = batch.select(["shift_id", "ts", "order_ids", "pickup_m"]).to_pylist()
            feed_rows.extend(data)
            for row in data:
                raw_ids = row["order_ids"] or []
                target_ids.update(str(key) for key in raw_ids)
            del data, batch
            peak_ws = max(peak_ws, _working_set()[1])
        reader_stats = dict(reader.stats)

    orders, order_scan = load_safe_order_features(target_ids)
    events = []
    issues = Counter()
    for row in feed_rows:
        event_timestamp = row["ts"] if isinstance(row["ts"], str) else row["ts"].isoformat(sep=" ")
        event_time = datetime.fromisoformat(event_timestamp)
        ids = [str(key) for key in (row["order_ids"] or [])]
        distances = row["pickup_m"] or []
        issues["raw_frames"] += 1
        if len(ids) != len(distances):
            issues["position_mismatch_rows"] += 1
            continue
        candidates = {}
        ordered_ids = []
        seen_ids = set()
        for key, raw_distance in zip(ids, distances):
            if key in seen_ids:
                issues["duplicate_ids_in_frame"] += 1
                continue
            seen_ids.add(key)
            source = orders.get(key)
            if source is None:
                issues["missing_order_rows"] += 1
                continue
            if datetime.fromisoformat(source["created_ts"]) > event_time:
                issues["future_created_positions"] += 1
                continue
            try:
                distance = float(raw_distance)
            except ValueError:
                issues["invalid_positions"] += 1
                continue
            if not math.isfinite(distance) or distance < 0 or source["fare"] <= 0 or source["trip_minutes"] <= 0:
                issues["invalid_positions"] += 1
                continue
            candidates[key] = {
                "id": key, "fare": source["fare"], "counterLimit": source["counter_limit"],
                "pickupM": distance, "pickupMinutes": max(1, math.ceil(distance / PICKUP_SPEED)),
                "tripMinutes": source["trip_minutes"],
            }
            ordered_ids.append(key)
        if len(candidates) < 2:
            continue
        python_orders = {key: {
            "fare": candidates[key]["fare"], "counter_limit": candidates[key]["counterLimit"],
            "pickup_m": candidates[key]["pickupM"], "pickup_minutes": candidates[key]["pickupMinutes"],
            "trip_minutes": candidates[key]["tripMinutes"],
        } for key in ordered_ids}
        original_ranking = ranked_offers(ordered_ids, python_orders, {}, None)
        events.append({"candidates": [candidates[key] for key in ordered_ids],
            "original_ranking": original_ranking, "timestamp": event_timestamp})
    node = subprocess.run(["node", str(ROOT / "qa" / "revalidation" / "js_strategy_choices.mjs")],
        input=json.dumps([{"candidates": row["candidates"]} for row in events]),
        text=True, capture_output=True, check=True, cwd=ROOT)
    node_result = json.loads(node.stdout)
    choices = node_result["choices"]

    strategy_selected = {key: [] for key in ("A", "B", "C", "D", "E")}
    top_rankings_equal = 0
    rank_positions_compared = 0
    exact_full_ranking_equal = 0
    pairwise = Counter()
    for event, result in zip(events, choices):
        py_rank = event["original_ranking"]
        js_rank = result["ranking"]
        ranks_equal = len(py_rank) == len(js_rank) and all(
            py[0] == js["id"] and py[2] == js["price"]
            and math.isclose(py[1], js["hourly"], rel_tol=0, abs_tol=1e-9)
            for py, js in zip(py_rank, js_rank))
        if ranks_equal:
            exact_full_ranking_equal += 1
        if (py_rank[0][0] if py_rank else None) == (result["D"]["id"] if result["D"] else None):
            top_rankings_equal += 1
        rank_positions_compared += max(len(py_rank), len(js_rank))
        for strategy in strategy_selected:
            if strategy in ("D", "E"):
                selected = {"id": py_rank[0][0], "hourly": py_rank[0][1]} if py_rank else None
            else:
                selected = result[strategy]
            if selected:
                strategy_selected[strategy].append(selected)
        picks = {key: (row[0][0] if row else None) for key, row in {
            "A": [(result["A"]["id"],)] if result["A"] else [],
            "B": [(result["B"]["id"],)] if result["B"] else [],
            "C": [(result["C"]["id"],)] if result["C"] else [],
            "D": py_rank,
            "E": py_rank,
        }.items()}
        for a, first in picks.items():
            for b, second in picks.items():
                if a < b and first != second:
                    pairwise[f"{a}-{b}"] += 1

    all_strategy_summaries = {}
    for strategy, selections in strategy_selected.items():
        rates = [row["hourly"] for row in selections]
        all_strategy_summaries[strategy] = {
            "recommendations": len(selections), "abstentions": len(events) - len(selections),
            "mean_potential_gross_rub_per_hour": round(mean(rates), 4) if rates else None,
            "median_potential_gross_rub_per_hour": round(median(rates), 4) if rates else None,
        }
    rss_now, process_peak = _working_set()
    result = {
        "run_id": run_id,
        "status": "PASS" if events and top_rankings_equal == len(events) and exact_full_ranking_equal == len(events) else "FAIL",
        "sample_selection": {"date": DAY, "seed": SEED, "method": "seeded draw among indexed shifts on the date with >=10 minutes; EXP-01 IDs excluded",
            "eligible_shifts": len(eligible_ids), "selected_shift_id": sample["shift_id"],
            "shift_start": sample["start"].isoformat(sep=" "), "sample_end_exclusive": sample["window_end"].isoformat(sep=" "),
            "independent_of_exp01": sample["shift_id"] not in KNOWN_EXP01},
        "inputs": {"feed_file": f"data/processed/feed_snapshots/{DAY}.parquet", "feed_rows_read": len(feed_rows),
            "feed_reader_stats": reader_stats, "order_lookup": order_scan,
            "order_ids_in_sample_feed": len(target_ids), "events_with_two_or_more_valid_candidates": len(events),
            "candidate_positions_used": sum(len(event["candidates"]) for event in events),
            "data_issues": dict(issues)},
        "original_python_vs_js_port": {"top_choice_matches": top_rankings_equal, "eligible_event_count": len(events),
            "full_ranking_matches": exact_full_ranking_equal, "rank_positions_compared": rank_positions_compared,
            "price_and_hourly_tolerance": "price exact; hourly <= 1e-9"},
        "strategy_comparison": {"metrics_are_potential_gross_proxy_not_actual_income": True,
            "strategies": all_strategy_summaries, "pairwise_changed_decisions": dict(pairwise)},
        "leakage_controls": {"decision_window_only": True, "future_created_candidates_removed": issues["future_created_positions"],
            "outcome_columns_accessed": [], "historical_labels_available": False,
            "limitations": ["One shift and one 10-minute window; no independent human labels.",
                "No precision/recall/F1 or driver acceptance claims.",
                "Parquet feed and orders.csv were read-only; only aggregate result was persisted."]},
        "input_projection_sha256": hashlib.sha256(json.dumps(
            [(event["timestamp"], event["candidates"]) for event in events], sort_keys=True,
            separators=(",", ":")).encode()).hexdigest(),
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 3),
        "cpu_ms": round((time.process_time() - user_before) * 1000, 3),
        "working_set_bytes": rss_now, "peak_working_set_bytes": max(peak_ws, process_peak),
        "peak_working_set_mib": round(max(peak_ws, process_peak) / (1024 * 1024), 3),
        "js_port_process_resources": node_result["resources"],
        "external_requests": 0, "workers": 1,
    }
    out_dir = ROOT / "qa" / "revalidation" / "results"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{run_id}.json"
    out_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return {"output": str(out_path), **result}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    args = parser.parse_args()
    print(json.dumps(run(args.run_id), indent=2))
