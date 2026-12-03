"""Bounded Windows benchmarks for original offline components."""
import argparse
import csv
import ctypes
from datetime import datetime, timedelta
import hashlib
import json
from math import ceil
import os
from pathlib import Path
import re
from statistics import mean
import subprocess
import sys
import time
from ctypes import wintypes as w

ROOT=Path(__file__).resolve().parents[2]
QA=ROOT/"qa"
sys.path.insert(0,str(QA/"revalidation"))
from reader_smoke import _MemoryCounters
MIB=1024**2
BUDGET_NS=30*10**9
GROWTH=8*MIB
PROJECTION=QA/"experiments/strategy_comparison/results/stage71-04"


class MemoryStatus(ctypes.Structure):
    _fields_=[("length",w.DWORD),("load",w.DWORD)]+[(field,ctypes.c_ulonglong) for field in
        ("total","available","page_total","page_available","virtual_total","virtual_available","extended")]


class MemoryCounters(ctypes.Structure):
    _fields_=_MemoryCounters._fields_+[("private_commit",ctypes.c_size_t)]


def memory():
    kernel=ctypes.WinDLL("kernel32",use_last_error=True)
    kernel.GetCurrentProcess.restype=w.HANDLE
    process=kernel.GetCurrentProcess()
    read=ctypes.WinDLL("psapi",use_last_error=True).GetProcessMemoryInfo
    read.argtypes=[w.HANDLE,ctypes.POINTER(MemoryCounters),w.DWORD]
    counters=MemoryCounters()
    counters.cb=ctypes.sizeof(counters)
    handles=w.DWORD()
    kernel.GetProcessHandleCount.argtypes=[w.HANDLE,ctypes.POINTER(w.DWORD)]
    status=MemoryStatus()
    status.length=ctypes.sizeof(status)
    if not (read(process,ctypes.byref(counters),counters.cb) and
            kernel.GetProcessHandleCount(process,ctypes.byref(handles)) and
            kernel.GlobalMemoryStatusEx(ctypes.byref(status))):
        raise ctypes.WinError(ctypes.get_last_error())
    return dict(ws=counters.WorkingSetSize,peak_ws=counters.PeakWorkingSetSize,
                private_commit=counters.private_commit,handles=handles.value,available=status.available)


def percentiles(ns):
    vals=sorted(ns)
    if not vals:
        return dict(p50_ns=None,p95_ns=None,p99_ns=None,min_ns=None,max_ns=None,mean_ns=None)
    def pct(q):
        return vals[(len(vals)*q+99)//100-1]
    return dict(p50_ns=pct(50),p95_ns=pct(95),p99_ns=pct(99),
                min_ns=vals[0],max_ns=vals[-1],mean_ns=mean(vals))


def stop_reason(now, start, mem, warm, ceiling, errors):
    if errors:
        return "error"
    if now-start>=BUDGET_NS:
        return "time"
    if mem["available"]<512*MIB:
        return "available_ram"
    if mem["peak_ws"]>ceiling:
        return "peak_ws"
    if mem["ws"]-warm["ws"]>GROWTH:
        return "working_set_growth"
    return ""


def series(op,n,deadline_start,mem=memory,clock=time.perf_counter_ns):
    data=[]
    errors=[]
    totals={}
    stable_results={}
    cpu=os.times()
    started=clock()
    before=mem()
    reason=""
    for i in range(n):
        if clock()-deadline_start>=BUDGET_NS:
            reason="time"
            break
        t=clock()
        try:
            key,result,addition=op(i)
            elapsed=clock()-t
            if key in stable_results and stable_results[key]!=result:
                raise ValueError(f"nondeterministic result: {key}")
            stable_results[key]=result
            data.append(elapsed)
            for k,v in addition.items():
                totals[k]=totals.get(k,0)+v
        except Exception as exc:
            errors.append(f"{type(exc).__name__}: {exc}")
            break
    after=mem()
    spent=os.times()
    return dict(operations=len(data)+len(errors),errors=len(errors),error_details=errors,
                stop=reason,wall_ns=clock()-started,cpu_user_s=spent.user-cpu.user,
                cpu_system_s=spent.system-cpu.system,ws_before=before["ws"],ws_after=after["ws"],
                peak_ws=after["peak_ws"],**percentiles(data),**totals),after


class Run:
    def __init__(self, mode):
        self.mode=mode
        self.start=time.perf_counter_ns()
        self.cpu=os.times()
        self.ceiling=(64 if mode in ("reader","cycle") else 32)*MIB
        self.data={}
        self.latency=[]
        self.memory=[]
        self.warm=self.point("before_import")
        self.block=""

    def point(self,label):
        snapshot=memory()
        self.memory.append(dict(point=label,**snapshot))
        return snapshot

    def execute(self,name,op,limit,initializing=False):
        if self.block:
            return False
        result,after=series(op,limit,self.start)
        self.block=result["stop"] or stop_reason(time.perf_counter_ns(),self.start,after,after if initializing else self.warm,
                                                  self.ceiling,result["errors"])
        self.latency.append(dict(series=name,**result,gate=self.block))
        self.memory.append(dict(point=name,**after))
        return not self.block

    def warmup(self):
        self.warm=self.point("after_warmup")


def load_scorer():
    sys.path.insert(0,str(ROOT/"backend"))
    from voice import order_scoring
    return order_scoring


def scorer_run(run):
    scorer=load_scorer()
    run.point("after_import")
    def pool(size,kind):
        return {str(i):dict(fare=120 if kind=="low" or kind=="mixed" and i%2 else 600+i,
                            pickup_minutes=2+i%8,trip_minutes=20,pickup_m=333*(2+i%8),
                            counter_limit=750) for i in range(size)}
    mode=dict(min_fare=600,max_pickup=6,max_pickup_m=1500)
    def operation(items,prefs,filter_only=False):
        if filter_only:
            result=tuple((key,value) for key,item in items.items()
                         if (value:=scorer.offer_terms(item,prefs,None)) is not None)
        else:
            result=tuple(scorer.ranked_offers(items,items,prefs,None))
        return 0,result,dict(input_candidates=len(items),result_items=len(result))
    run.execute("first_rank_call",lambda _:operation(pool(10,"mixed"),{}),1,initializing=True)
    run.warmup()
    cases=[(f"mixed_{n}",pool(n,"mixed"),{},False) for n in (1,5,10,25,50,100)]
    cases.extend([(f"{kind}_25",pool(25,kind),{},False) for kind in ("low","all")])
    cases.extend([("personalized_25",pool(25,"mixed"),mode,False),("filter_only_25",pool(25,"mixed"),mode,True)])
    for name,items,prefs,filter_only in cases:
        for n in (10,100):
            if not run.execute(f"{name}_{n}",lambda _:operation(items,prefs,filter_only),n):
                return
    same=pool(25,"mixed")
    if run.execute("same_100",lambda _:operation(same,{}),100):
        run.execute("same_400",lambda _:operation(same,{}),400)
    changing=[(same,{}),(same,mode),({},{}),(pool(50,"all"),{})]
    def alternate(i):
        _,result,counts=operation(*changing[i%4])
        return i%4,result,counts
    if run.execute("alternating_100",alternate,100):
        run.execute("alternating_400",alternate,400)


def windows():
    data=json.loads((PROJECTION/"manifest.json").read_text(encoding="utf-8"))
    return [(int(w["shift"]),datetime.fromisoformat(w["start"]),w["date"]) for w in data["windows"]]


def reader_run(run, joined=False, out=None, long_series=0):
    from feed_snapshots_reader import FeedSnapshots
    pairs=windows()
    old=pairs[0]
    other=next(p for p in pairs if p[2]!=old[2])
    ids={str(w[0]):None for w in (old,other)}
    with (ROOT/"data/shifts.csv").open(newline="",encoding="utf-8-sig") as src:
        for row in csv.DictReader(src):
            if row["shift_id"] in ids:
                ids[row["shift_id"]]=int(row["driver_id"])
            if all(ids.values()):
                break
    run.point("after_import")
    orders={}
    if joined:
        scorer=load_scorer()
        with (PROJECTION/"orders.jsonl").open(encoding="utf-8") as src:
            for line in src:
                key,created,_,_,seconds,fare,suggested=json.loads(line)
                f=int(fare)
                orders[key]=(datetime.fromisoformat(created),f,ceil(int(seconds)/60),
                             scorer.counter_limit(f,int(suggested or f)))
        run.data["compact_projection_bytes"]=(PROJECTION/"orders.jsonl").stat().st_size
    with FeedSnapshots(file_cache=1) as reader:
        run.data.update(pyarrow=reader.pa.__version__,cache=1,release_unused=reader.release_unused)
        run.point("after_reader_open")
        def query(item,minutes,driver=False,force_empty=False):
            sid,start,_=item
            end=start+timedelta(minutes=minutes)
            if force_empty:
                sid=-1
            rows=decoded=decisions=picks=0
            h=hashlib.sha256()
            if driver:
                batch=reader.last_snapshot(ids[str(sid)],start,end)
                batches=() if batch is None else (batch,)
            else:
                batches=reader.shift_window(sid,start,end)
            for batch in batches:
                rows+=batch.num_rows
                decoded+=batch.nbytes
                if joined:
                    for raw in batch.to_pylist():
                        pool={}
                        for oid,distance in zip(raw["order_ids"],raw["pickup_m"],strict=True):
                            key=str(oid)
                            entry=orders.get(key)
                            if entry and entry[0]<=raw["ts"] and entry[1]>0 and entry[2]>0 and distance>=0:
                                _,fare,trip,cap=entry
                                pool[key]=dict(fare=fare,trip_minutes=trip,counter_limit=cap,
                                               pickup_m=distance,pickup_minutes=max(1,ceil(distance/333)))
                        ranked=scorer.ranked_offers(pool,pool,{},None)
                        decisions+=1
                        if ranked:
                            assert ranked[0][0] in pool and ranked[0][1]>=600
                            picks+=1
                        h.update(repr((raw["ts"],ranked[:1])).encode())
            stats=reader.stats
            if force_empty and rows:
                raise ValueError("unexpected rows for missing shift")
            return (sid,start.isoformat(),minutes,driver),(rows,h.hexdigest()),dict(rows=rows,decoded_bytes=decoded,
                groups=stats["groups_read"],candidate_groups=stats["candidates"],files_touched=stats["files_touched"],
                decisions=decisions,picks=picks)
        run.execute("first_10min",lambda _:query(old,10),1,initializing=True)
        run.warmup()
        if joined:
            for i,item in enumerate(pairs[:4],1):
                if not run.execute(f"shift_{i}",lambda _:query(item,10),1):
                    break
            if not run.block:
                run.execute("cycling_first_4_shifts_12",lambda i:query(pairs[i%4],10),12)
            if not run.block:
                run.execute("empty_window",lambda _:query(old,1,force_empty=True),1)
        else:
            for length in (1,5,10,30):
                if not run.execute(f"one_window_{length}min",lambda _:query(old,length),1):
                    break
            if run.execute("same_window_10",lambda _:query(old,10),10):
                if run.execute("alternating_dates_10",lambda i:query((old,other)[i%2],10),10):
                    run.execute("alternating_drivers_5",lambda i:query((old,other)[i%2],10,driver=True),5)
        if long_series:
            series_sizes = [("long_reader_10", 10), ("long_reader_100", 100)]
            if long_series == 1000:
                series_sizes.extend((f"reader_1000_block_{number:02d}", 100) for number in range(1, 11))
            for name, count in series_sizes:
                if not run.execute(name, lambda i: query((old, other)[i % 2], 10), count):
                    break
                run.data.setdefault("long_reader_checkpoints", {})[name] = {
                    "arrow_bytes": reader.pool.bytes_allocated(), "open_files": reader.open_files,
                }
            if not run.block:
                run.execute("empty_shift",lambda _:query(old,1,force_empty=True),1)
        if not run.block:
            run.execute("requery",lambda _:query(old,1),1)
        run.data["parquet_open_before_close"]=reader.open_files
    run.data["parquet_open_after_close"]=reader.open_files
    run.point("after_reader_close")
    if not joined and not run.block:
        failure_probes(run,out,pairs[0], long_series)


def failure_probes(run,out,item, repeat_corrupt=False):
    from feed_snapshots_reader import FeedSnapshots
    fixture=out/"bad_parquet"
    fixture.mkdir()
    manifest=ROOT/"data/processed/feed_snapshots/manifest.json"
    (fixture/"manifest.json").write_bytes(manifest.read_bytes())
    index=ROOT/"data/experiments/out/read_speed/rowgroups.sqlite"
    sid,stamp,day=item
    end=stamp+timedelta(minutes=10)
    path=fixture/f"{day}.parquet"
    checks={}
    for name in ("missing","corrupt","invalid_cache"):
        if name=="corrupt":
            path.write_bytes(b"synthetic invalid parquet")
        before=memory()
        entered=False
        try:
            with FeedSnapshots(fixture,index,file_cache=0 if name=="invalid_cache" else 1) as reader:
                entered=True
                list(reader.shift_window(sid,stamp,end))
        except (OSError,ValueError) as error:
            expected= (name=="missing" and isinstance(error,FileNotFoundError) or
                       name=="corrupt" and type(error).__name__=="ArrowInvalid" or
                       name=="invalid_cache" and type(error) is ValueError)
            checks[name]=dict(expected=expected,exception=type(error).__name__,
                opened_reader=entered,handles_delta=memory()["handles"]-before["handles"],
                parquet_open_after_close=reader.open_files if entered else None)
        else:
            checks[name]=dict(expected=False,exception=None)
    with FeedSnapshots(file_cache=1) as reader:
        checks["recovery"]=dict(rows=sum(batch.num_rows for batch in reader.shift_window(sid,stamp,end)))
    if repeat_corrupt:
        handles = [memory()["handles"]]
        open_files = []
        for _ in range(5):
            with FeedSnapshots(fixture,index,file_cache=1) as reader:
                try:
                    list(reader.shift_window(sid,stamp,end))
                except ValueError as exc:
                    if type(exc).__name__ != "ArrowInvalid":
                        raise
                else:
                    raise ValueError("corrupt Parquet was unexpectedly readable")
            open_files.append(reader.open_files)
            handles.append(memory()["handles"])
        checks["corrupt_repeats"] = dict(handles=handles, parquet_open_after_close=open_files)
    run.data["failure_probes"]=checks
    if not all(checks[k]["expected"] for k in ("missing","corrupt","invalid_cache")) or not checks["recovery"]["rows"]:
        run.block="failure_probe"
    run.point("after_recovery")


def rag_run(run):
    import importlib.util
    # The package initializer eagerly imports the provider SDK. The original
    # dependency-free core has no relative imports.
    spec=importlib.util.spec_from_file_location("drivee_rag_core",ROOT/"backend/voice/rag/core.py")
    core=importlib.util.module_from_spec(spec)
    sys.modules[spec.name]=core
    spec.loader.exec_module(core)
    src=ROOT/"backend/voice/rag/fixtures/winter_yakutia_2026_verified.json"
    docs=[core.Document(r["source_event_id"],r["title"],r["title"],{k:r[k] for k in ("venue","category") if k in r})
          for r in json.loads(src.read_text(encoding="utf-8"))]
    run.data.update(documents=len(docs),input_bytes=src.stat().st_size,embedding_dimensions=None,candidate_limit=10,result_limit=5)
    run.point("after_import")
    def operation(i,metadata=False):
        k=i%2
        if metadata:
            result=core.filter_documents(docs,{"category":["opera","festival"][k]},limit=10)
            selected=tuple(x.id for x in result)
        else:
            result=core.hybrid_search(["Якутия","Театр"][k],docs,candidate_limit=10,result_limit=5)
            selected=tuple(x.document.id for x in result)
        assert len(selected)<=(10 if metadata else 5)
        return k,selected,dict(result_items=len(selected))
    run.execute("first",operation,1,initializing=True)
    run.warmup()
    for name,meta in [("metadata",True),("lexical",False)]:
        for n in (10,100):
            if not run.execute(f"{name}_{n}",lambda i: operation(i,meta),n):
                return


def write(out,run):
    end=run.point("end")
    elapsed=time.perf_counter_ns()-run.start
    cpu=os.times()
    for name,rows in [("latency",run.latency),("memory",run.memory)]:
        with (out/f"{name}.csv").open("x",encoding="utf-8",newline="") as stream:
            fields=list(dict.fromkeys(k for row in rows for k in row))
            writer=csv.DictWriter(stream,fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)
    def dump(name,data):
        (out/f"{name}.json").write_text(json.dumps(data,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
    sha=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
    sources=["backend/voice/order_scoring.py","backend/voice/work_area.py","backend/voice/demand.py",
             "frontend/app/shift/data/yakutsk-districts.json","data/feed_snapshots_reader.py",
             "backend/voice/rag/core.py","backend/voice/rag/fixtures/winter_yakutia_2026_verified.json",
             "data/processed/feed_snapshots/manifest.json","data/experiments/out/read_speed/rowgroups.sqlite"]
    hashes={}
    for name in sources:
        with (ROOT/name).open("rb") as stream:
            hashes[name]=hashlib.file_digest(stream,"sha256").hexdigest()
    for p in (PROJECTION/"manifest.json",PROJECTION/"orders.jsonl"):
        hashes[p.relative_to(ROOT).as_posix()]=hashlib.sha256(p.read_bytes()).hexdigest()
    dump("manifest",dict(sha=sha,python=sys.version,mode=run.mode,local_only=True,workers=1,source_hashes=hashes))
    dump("summary",dict(experiment=run.mode,gate=run.block or "within_budget",
         operations=sum(v["operations"] for v in run.latency),errors=sum(v["errors"] for v in run.latency),
         final_minus_warm_ws=end["ws"]-run.warm["ws"],**run.data))
    dump("resource-usage",dict(wall_ns=elapsed,cpu_user_s=cpu.user-run.cpu.user,
         cpu_system_s=cpu.system-run.cpu.system,initial_ws=run.memory[0]["ws"],warm_ws=run.warm["ws"],
         final_ws=end["ws"],peak_ws=end["peak_ws"],output_bytes=sum(p.stat().st_size for p in out.rglob("*") if p.is_file())))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment",required=True,choices=["local"])
    parser.add_argument("--mode",required=True,choices=["scorer","reader","cycle","rag"])
    parser.add_argument("--run-id",required=True)
    parser.add_argument("--reader-long", nargs="?", const=1000, default=0, type=int, choices=(100, 1000),
                        help="Add bounded reader series and repeated corrupt-file probes")
    a=parser.parse_args()
    if a.reader_long and a.mode != "reader":
        parser.error("--reader-long requires --mode reader")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,63}",a.run_id):
        parser.error("invalid run ID")
    out=Path(__file__).parent/"results"/a.run_id
    out.mkdir(parents=True,exist_ok=False)
    run=Run(a.mode)
    if run.warm["available"]<512*MIB:
        run.block="available_ram"
    else:
        if a.mode=="scorer":
            scorer_run(run)
        elif a.mode=="rag":
            rag_run(run)
        else:
            reader_run(run,a.mode=="cycle",out, a.reader_long)
    write(out,run)
    return int(any(v["errors"] for v in run.latency) or run.block=="failure_probe")


if __name__=="__main__":
    sys.exit(main())
