"""Read bounded windows from the original reader, project allowlisted features."""
import csv
from collections import Counter
from datetime import datetime, timedelta
import json
from pathlib import Path
import random
import sqlite3
import sys
import time

ROOT = Path(__file__).resolve().parents[3]
sys.path[:0] = [str(ROOT/"data"), str(ROOT/"qa/scoring")]
from evaluator import peak_rss

SEED = 712026
EXCLUDED = {"34176","65266","70736","17406"}
COLS = ("order_id","created_ts","from_zone","to_zone","trip_duration_s","passenger_price","recommended_price")


def sample(indexed, records):
    rng = random.Random(SEED)
    days = sorted(indexed)
    selected_days = sorted(rng.sample([day for day in days if day not in ("2025-12-01","2025-12-02")],5))
    candidates = {day:[] for day in selected_days}
    for row in records:
        day = row["shift_start"][:10]
        if day not in candidates or row["shift_id"] in EXCLUDED or row["shift_id"] not in indexed[day]:
            continue
        start = datetime.fromisoformat(row["shift_start"])
        if datetime.fromisoformat(row["shift_end"])-start >= timedelta(minutes=10) and row["driver_id"]:
            candidates[day].append(row)
    result, drivers = [], set()
    for day, rows in candidates.items():
        rows.sort(key=lambda r:r["shift_id"])
        rng.shuffle(rows)
        count = 0
        for row in rows:
            if row["driver_id"] in drivers:
                continue
            start = datetime.fromisoformat(row["shift_start"])
            drivers.add(row["driver_id"])
            result.append(dict(shift=row["shift_id"],date=day,start=str(start),end=str(start+timedelta(minutes=10)),
                               driver_cluster=f"cluster-{len(drivers):02}"))
            count += 1
            if count == 2:
                break
        if count!=2:
            raise ValueError(f"{day}: insufficient distinct drivers")
    return result


def dump(path, obj):
    path.write_text(json.dumps(obj,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")


def extract(out):
    start,cpu = time.perf_counter(),time.process_time()
    import pyarrow
    pyarrow.set_cpu_count(1)
    pyarrow.set_io_thread_count(1)
    from feed_snapshots_reader import FeedSnapshots
    data = ROOT/"data"
    file = data/"experiments/out/read_speed/rowgroups.sqlite"
    dates = sorted(p.stem for p in (data/"processed/feed_snapshots").glob("????-??-??.parquet"))
    picked_days = random.Random(SEED).sample([d for d in dates if d not in ("2025-12-01","2025-12-02")],5)
    with sqlite3.connect(file.as_uri()+"?mode=ro",uri=True) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("PRAGMA cache_size=-256")
        db.execute("PRAGMA mmap_size=0")
        indices = {d:set() for d in dates}
        for day in picked_days:
            indices[day] = {str(r[0]) for r in db.execute(
                "SELECT DISTINCT shift_group.shift_id FROM shift_group JOIN files USING(file_id) WHERE files.name=?",
                (day+".parquet",))}
    with (data/"shifts.csv").open(newline="",encoding="utf-8-sig") as src:
        windows = sample(indices,csv.DictReader(src))
    targets, progress, counts = set(), [], Counter()
    frames = out/"frames.jsonl"
    with frames.open("x",encoding="utf-8") as dst, FeedSnapshots(file_cache=1,candidate_limit=1344) as reader:
        for i,window in enumerate(windows,1):
            count = 0
            for batch in reader.shift_window(int(window["shift"]),datetime.fromisoformat(window["start"]),
                                             datetime.fromisoformat(window["end"])):
                for row in batch.select(["ts","order_ids","pickup_m"]).to_pylist():
                    ts = datetime.fromisoformat(str(row["ts"]))
                    if not datetime.fromisoformat(window["start"])<=ts<datetime.fromisoformat(window["end"]):
                        counts["out_of_window"]+=1
                        continue
                    ids = [str(x) for x in (row["order_ids"] or [])]
                    distances = row["pickup_m"] or []
                    if len(ids)!=len(distances):
                        counts["misaligned_rows"]+=1
                        continue
                    targets.update(ids)
                    if len(targets)>20000 or counts["frames"]>=20000:
                        raise ValueError("fixed bounded extraction budget exceeded")
                    dst.write(json.dumps([window["shift"],str(ts),list(zip(ids,distances))],separators=(",",":"))+"\n")
                    counts.update(frames=1,positions=len(ids))
                    count+=1
            window.update(frames=count,reader_stats=dict(reader.stats))
            if i in (1,4,10):
                dst.flush()
                progress.append(dict(windows=i,**counts,bytes=frames.stat().st_size,peak_rss=peak_rss(),
                                     wall=time.perf_counter()-start,cpu=time.process_time()-cpu))
    scanned,found = 0,set()
    with (data/"orders.csv").open(newline="",encoding="utf-8-sig") as src, (out/"orders.jsonl").open("x",encoding="utf-8") as dst:
        reader = csv.reader(src)
        header = next(reader)
        index = [header.index(c) for c in COLS]
        for row in reader:
            scanned += 1
            key = row[index[0]]
            if key not in targets or key in found:
                continue
            dst.write(json.dumps([row[j] for j in index],separators=(",",":"))+"\n")
            found.add(key)
            if targets==found:
                break
    dump(out/"manifest.json",dict(seed=SEED,dates_available=dates,windows=windows,excluded=sorted(EXCLUDED),
         columns=COLS,source="historical_read_only",orders_scanned=scanned,missing_order_ids=len(targets-found),
         frame_counts=dict(counts),pyarrow=pyarrow.__version__))
    dump(out/"reader-resources.json",dict(progress=progress,wall_s=time.perf_counter()-start,cpu_s=time.process_time()-cpu,
         peak_rss=peak_rss(),projection_bytes=sum((out/n).stat().st_size for n in ("frames.jsonl","orders.jsonl"))))


if __name__=="__main__":
    import argparse
    import re
    p=argparse.ArgumentParser()
    p.add_argument("--environment",required=True,choices=["local"])
    p.add_argument("--run-id",required=True)
    a=p.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,63}",a.run_id):
        p.error("invalid run id")
    out=Path(__file__).parent/"results"/a.run_id
    out.mkdir(parents=True,exist_ok=False)
    extract(out)
