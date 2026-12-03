"""Read-only smoke check of the repository's original Parquet/SQLite reader."""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "data"))

from feed_snapshots_reader import FeedSnapshots  # noqa: E402


class _MemoryCounters(ctypes.Structure):
    _fields_ = [
        ("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
        ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
        ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t),
    ]


def _working_set() -> tuple[int, int]:
    counters = _MemoryCounters()
    counters.cb = ctypes.sizeof(counters)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    psapi = ctypes.WinDLL("psapi", use_last_error=True)
    kernel32.GetCurrentProcess.restype = ctypes.c_void_p
    psapi.GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(_MemoryCounters), ctypes.c_ulong]
    psapi.GetProcessMemoryInfo.restype = ctypes.c_int
    process = kernel32.GetCurrentProcess()
    ok = psapi.GetProcessMemoryInfo(process, ctypes.byref(counters), counters.cb)
    if not ok:
        raise ctypes.WinError(ctypes.get_last_error())
    return counters.WorkingSetSize, counters.PeakWorkingSetSize


def run(run_id: str) -> dict:
    if os.name != "nt":
        raise RuntimeError("This resource sampler currently requires Windows.")
    started = time.perf_counter()
    cpu_before = os.times()
    results = []
    peak_working_set = _working_set()[1]
    fixtures = ROOT / "qa" / "backtesting" / "fixtures" / "exp01"
    with FeedSnapshots(file_cache=1, candidate_limit=1344) as reader:
        for sample_dir in sorted(fixtures.iterdir()):
            sample = json.loads((sample_dir / "sample.json").read_text(encoding="utf-8"))
            start = datetime.strptime(sample["start"], "%Y-%m-%d %H:%M:%S")
            end = datetime.strptime(sample["end"], "%Y-%m-%d %H:%M:%S")
            rows = batches = 0
            query_started = time.perf_counter()
            for batch in reader.shift_window(int(sample["shift_id"]), start, end):
                rows += batch.num_rows
                batches += 1
                del batch
                peak_working_set = max(peak_working_set, _working_set()[1])
            query_ms = (time.perf_counter() - query_started) * 1000
            results.append({
                "sample": sample_dir.name,
                "window_start": sample["start"],
                "window_end_exclusive": sample["end"],
                "rows_returned": rows,
                "batches_returned": batches,
                "reader_stats": dict(reader.stats),
                "query_ms": round(query_ms, 3),
            })
    cpu_after = os.times()
    current_working_set, process_peak_working_set = _working_set()
    peak_working_set = max(peak_working_set, process_peak_working_set)
    return {
        "run_id": run_id,
        "status": "PASS" if all(row["rows_returned"] > 0 for row in results) else "FAIL",
        "reader": "data/feed_snapshots_reader.py",
        "python": sys.version.split()[0],
        "pyarrow": __import__("pyarrow").__version__,
        "index_mode": "SQLite URI mode=ro; query_only=ON; cache=-256 KiB; mmap=0",
        "parquet_threads": 1,
        "file_cache": 1,
        "samples": results,
        "elapsed_ms": round((time.perf_counter() - started) * 1000, 3),
        "cpu_user_ms": round((cpu_after.user - cpu_before.user) * 1000, 3),
        "cpu_system_ms": round((cpu_after.system - cpu_before.system) * 1000, 3),
        "working_set_bytes": current_working_set,
        "peak_working_set_bytes": peak_working_set,
        "peak_working_set_mib": round(peak_working_set / (1024 * 1024), 3),
        "external_requests": 0,
        "note": "Counts only; each RecordBatch is released after reading its row count. No source rows are copied to the report.",
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-id", required=True)
    args = parser.parse_args()
    output = run(args.run_id)
    out_dir = ROOT / "qa" / "revalidation" / "results"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{args.run_id}.json"
    out_path.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"output": str(out_path), **output}, indent=2))
