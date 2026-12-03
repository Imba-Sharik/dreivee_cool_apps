"""Compare the historical JS port with the repository's original Python scorer."""

from __future__ import annotations

import argparse
import csv
import ctypes
import json
import math
import os
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from voice.order_scoring import counter_limit, ranked_offers  # noqa: E402

PICKUP_SPEED_M_PER_MINUTE = 333


def rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def working_set() -> tuple[int, int]:
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
            ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
            ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
            ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(Counters), ctypes.c_ulong]
    psapi.GetProcessMemoryInfo.restype = ctypes.c_int
    if not psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(counters), counters.cb):
        raise ctypes.WinError(ctypes.get_last_error())
    return counters.WorkingSetSize, counters.PeakWorkingSetSize


def score_fixture(shift_id: str) -> tuple[list[dict], dict[str, int]]:
    folder = ROOT / "qa" / "backtesting" / "fixtures" / "exp01" / shift_id
    json.loads((folder / "sample.json").read_text(encoding="utf-8"))
    orders: dict[str, dict] = {}
    created_at: dict[str, str] = {}
    source_orders = rows(folder / "orders.csv")
    for row in source_orders:
        key = row["order_id"]
        if key in orders:
            continue
        fare = int(row["passenger_price"])
        suggested = int(row["recommended_price"] or fare)
        duration = int(row["trip_duration_s"])
        if duration <= 0 or fare <= 0:
            continue
        orders[key] = {
            "fare": fare,
            "counter_limit": counter_limit(fare, suggested),
            "trip_minutes": max(1, math.ceil(duration / 60)),
        }
        created_at[key] = row["created_ts"]

    feed = rows(folder / "feed_snapshots.csv")
    seen_frames: set[str] = set()
    rankings: list[dict] = []
    issues = Counter()
    for row in feed:
        ids = row["order_ids"].split(";") if row["order_ids"] else []
        distances = row["pickup_m"].split(";") if row["pickup_m"] else []
        issues["raw_frames"] += 1
        if len(ids) != len(distances):
            issues["position_mismatch_rows"] += 1
            continue
        candidates: dict[str, dict] = {}
        ordered_ids = []
        seen_ids = set()
        for key, raw_distance in zip(ids, distances):
            if key in seen_ids:
                issues["duplicate_ids_in_frame"] += 1
                continue
            seen_ids.add(key)
            base = orders.get(key)
            if base is None:
                issues["missing_orders"] += 1
                continue
            # Candidate availability is time-bounded; closed outcomes are never read.
            source_created = created_at.get(key)
            if source_created and source_created > row["ts"]:
                issues["future_created_positions"] += 1
                continue
            try:
                pickup_m = float(raw_distance)
            except ValueError:
                issues["invalid_positions"] += 1
                continue
            if not math.isfinite(pickup_m) or pickup_m < 0:
                issues["invalid_positions"] += 1
                continue
            candidates[key] = {
                **base,
                "pickup_m": pickup_m,
                "pickup_minutes": max(1, math.ceil(pickup_m / PICKUP_SPEED_M_PER_MINUTE)),
            }
            ordered_ids.append(key)
        if len(candidates) < 2:
            continue
        signature = f"{row['ts']}|" + ";".join(f"{key}:{candidates[key]['pickup_m']:g}" for key in ordered_ids)
        if signature in seen_frames:
            issues["exact_duplicate_frames"] += 1
            continue
        seen_frames.add(signature)
        ranking = ranked_offers(ordered_ids, candidates, {}, None)
        js_candidates = [{
            "id": key, "fare": candidates[key]["fare"], "counterLimit": candidates[key]["counter_limit"],
            "pickupM": candidates[key]["pickup_m"], "pickupMinutes": candidates[key]["pickup_minutes"],
            "tripMinutes": candidates[key]["trip_minutes"],
        } for key in ordered_ids]
        rankings.append({"timestamp": row["ts"], "ranking": ranking, "js_candidates": js_candidates})
    return rankings, dict(issues)


def compare(run_id: str, js_run_id: str) -> dict:
    started = time.perf_counter()
    cpu_before = os.times()
    initial_working_set, peak_working_set = working_set()
    js_dir = ROOT / "qa" / "backtesting" / "results" / js_run_id
    expected: dict[str, list[dict[str, str]]] = {}
    with (js_dir / "decisions.csv").open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            if row["strategy"] == "D":
                expected.setdefault(row["shift_id"], []).append(row)
    shift_results = []
    mismatch_examples = []
    exact_ranking_matches = 0
    eligible_count_matches = 0
    compared_ranks = 0
    total = matched = 0
    all_issues = Counter()
    for shift_id in ("34176", "65266", "70736"):
        rankings, issues = score_fixture(shift_id)
        all_issues.update(issues)
        shift_matched = 0
        shift_full_matches = 0
        js_rows = expected.get(shift_id, [])
        js_rankings = subprocess.run(
            ["node", str(ROOT / "qa" / "revalidation" / "js_port_rank.mjs")],
            input=json.dumps([{"candidates": row["js_candidates"]} for row in rankings]),
            text=True, capture_output=True, check=True, cwd=ROOT,
        )
        port_rankings = json.loads(js_rankings.stdout)
        for index in range(max(len(rankings), len(js_rows))):
            total += 1
            original = rankings[index] if index < len(rankings) else None
            js_row = js_rows[index] if index < len(js_rows) else None
            actual = original["ranking"][0][0] if original and original["ranking"] else ""
            wanted = js_row["order_id"] if js_row else ""
            same_time = bool(original and js_row and original["timestamp"] == js_row["ts"])
            python_ranking = original["ranking"] if original else []
            port_ranking = port_rankings[index] if index < len(port_rankings) else []
            ranks_equal = len(python_ranking) == len(port_ranking) and all(
                py_row[0] == js_rank["id"]
                and py_row[2] == js_rank["price"]
                and math.isclose(py_row[1], js_rank["hourly"], rel_tol=0, abs_tol=1e-9)
                for py_row, js_rank in zip(python_ranking, port_ranking)
            )
            if len(python_ranking) == len(port_ranking):
                eligible_count_matches += 1
            if ranks_equal:
                exact_ranking_matches += 1
                shift_full_matches += 1
            compared_ranks += max(len(python_ranking), len(port_ranking))
            if same_time and actual == wanted:
                matched += 1
                shift_matched += 1
            if (not same_time or actual != wanted or not ranks_equal) and len(mismatch_examples) < 10:
                mismatch_examples.append({"shift_id": shift_id,
                    "timestamp_js": js_row["ts"] if js_row else None,
                    "timestamp_python": original["timestamp"] if original else None,
                    "js_port_id": wanted, "original_python_id": actual,
                    "full_rankings_equal": ranks_equal})
        shift_results.append({"shift_id": shift_id, "original_rows": len(rankings),
            "js_decisions": len(js_rows),
            "matched_top_order": shift_matched,
            "full_ranking_matches": shift_full_matches})
    cpu_after = os.times()
    current_working_set, process_peak_working_set = working_set()
    result = {
        "run_id": run_id,
        "js_run_id": js_run_id,
        "algorithm_commit": "f685f85de6590d63fa95720a8f6fd52aa9e89f9f",
        "original_implementation": "backend/voice/order_scoring.py:ranked_offers",
        "js_implementation": "qa/backtesting/runner.mjs:currentPolicy (strategy D)",
        "decision_count": total,
        "matched_top_order": matched,
        "mismatched_top_order": total - matched,
        "full_ranking_matches": exact_ranking_matches,
        "eligible_candidate_count_matches": eligible_count_matches,
        "compared_rank_positions": compared_ranks,
        "status": "PASS" if total and matched == total and exact_ranking_matches == total else "FAIL",
        "shift_results": shift_results,
        "preprocessing_issues": dict(all_issues),
        "mismatch_examples": mismatch_examples,
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 3),
        "cpu_user_ms": round((cpu_after.user - cpu_before.user) * 1000, 3),
        "cpu_system_ms": round((cpu_after.system - cpu_before.system) * 1000, 3),
        "working_set_bytes": current_working_set,
        "peak_working_set_bytes": max(peak_working_set, process_peak_working_set),
        "peak_working_set_mib": round(max(peak_working_set, process_peak_working_set) / (1024 * 1024), 3),
        "external_requests": 0,
        "note": "The original Python scorer made the ranking decisions. No outcomes, final prices, status, or labels were read.",
    }
    out_dir = ROOT / "qa" / "revalidation" / "results"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{run_id}.json"
    out_path.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    return {"output": str(out_path), **result}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--js-run-id", required=True)
    args = parser.parse_args()
    print(json.dumps(compare(args.run_id, args.js_run_id), indent=2))
