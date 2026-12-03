"""Matched offline comparison. No external service or application runtime."""
import argparse
from collections import Counter, defaultdict
import csv
from itertools import groupby
import hashlib
import json
from math import ceil, isfinite
from pathlib import Path
import random
from statistics import mean, median
import subprocess
import sys
import time

from extract import ROOT, SEED, dump, peak_rss
MASTER = ROOT/"qa/sensitivity/master"
sys.path.insert(0,str(MASTER/"backend"))
from voice import order_scoring as scorer

MODES = {"pickup_5":{"max_pickup":5},"pickup_1500":{"max_pickup_m":1500},
         "min_fare_500":{"min_fare":500},"combined":{"max_pickup":5,"max_pickup_m":1500,"min_fare":500},
         "named_zone":{"work_area":"Центр"},"no_coordinates":{"home_direction":"Центр"}}


def gross(o):
    return 60*o["fare"]/max(1,o["pickup_minutes"]+o["trip_minutes"])


def rank(orders, mode=None, **extra):
    return scorer.ranked_offers(orders,orders,mode or {},scorer.work_area.DRIVER_START,**extra)


def choose(orders, key, personalized=True):
    result = {"A":None,"B":None,"C":None,"D":None,"E":None}
    if not orders:
        return result
    result.update(A=max(orders,key=lambda i: orders[i]["fare"]),
                  B=min(orders,key=lambda i: orders[i]["pickup_m"]),
                  E=random.Random(f"{SEED}:{key}").choice(tuple(orders)))
    for name,mode in [("C",{}),("D",MODES["pickup_5"] if personalized else {})]:
        ranked = rank(orders,mode)
        if ranked:
            result[name] = ranked[0][0]
    return result


def frame_key(shift, stamp, level, pool):
    projected = [(key, order["pickup_m"]) for key,order in pool.items()]
    return json.dumps([shift,stamp,level,projected],separators=(",",":"))


def candidates(entries, orders, stamp, issues):
    cleaned = {}
    seen = set()
    for key,meters in entries:
        if key in seen:
            issues["duplicate_positions"]+=1
            continue
        seen.add(key)
        o = orders.get(key)
        if o is None:
            issues["missing_order"]+=1
            continue
        if o["created"]>stamp:
            issues["future_order"]+=1
            continue
        if (type(meters) not in (int,float) or not isfinite(meters) or meters<0
                or o["fare"]<=0 or o["secs"]<=0):
            issues["invalid_position"]+=1
            continue
        cleaned[key] = dict(fare=o["fare"],counter_limit=o["cap"],trip_minutes=ceil(o["secs"]/60),
                            pickup_m=meters,pickup_minutes=max(1,ceil(meters/333)),
                            pickup_area=o["from"],dropoff_area=o["to"],pickup_point=None,dropoff_point=None)
    return cleaned


def ratio(a,b):
    return a/b if b else None


def distribution(values,prefix):
    vals=sorted(values)
    def pct(q):
        return vals[max(0,ceil(q*len(vals))-1)] if vals else None
    return {f"{prefix}_{name}": val for name,val in dict(
        mean=mean(vals) if vals else None,median=median(vals) if vals else None,
        p25=pct(.25),p75=pct(.75)).items()}


def paired(a,b):
    common=[(x,y) for x,y in zip(a,b,strict=True) if x is not None and y is not None]
    dif=[x[1]-y[1] for x,y in common]
    rel=[(x[1]-y[1])/y[1] for x,y in common if y[1]>0]
    both_off=sum(x is None and y is None for x,y in zip(a,b,strict=True))
    same=sum(x[0]==y[0] for x,y in common)
    return dict(frames=len(a),joint=len(common),same_order=same,both_abstain=both_off,
                target_only=sum(x is not None and y is None for x,y in zip(a,b,strict=True)),
                baseline_only=sum(x is None and y is not None for x,y in zip(a,b,strict=True)),
                agreement=ratio(same+both_off,len(a)),changed=ratio(len(a)-same-both_off,len(a)),
                **distribution(dif,"difference"),**distribution(rel,"relative"))


def run(out):
    started,cpu=time.perf_counter(),time.process_time()
    manifest=json.loads((out/"manifest.json").read_text(encoding="utf-8"))
    master=json.loads((MASTER.parent/"master-manifest.json").read_text(encoding="utf-8"))
    hashes={}
    for path,blob in master["git_blobs"].items():
        raw=(MASTER/path).read_bytes()
        if hashlib.sha1(f"blob {len(raw)}\0".encode()+raw).hexdigest()!=blob:
            raise ValueError(f"source mismatch: {path}")
        hashes[path]=hashlib.sha256(raw).hexdigest()
    orders={}
    with (out/"orders.jsonl").open(encoding="utf-8") as src:
        for line in src:
            key,created,origin,dest,secs,fare,suggested=json.loads(line)
            fare=int(fare)
            orders[key]={"created":created,"from":origin,"to":dest,"fare":fare,"secs":int(secs),
                         "cap":scorer.counter_limit(fare,int(suggested or fare))}
    all_values=defaultdict(list)
    attributes=defaultdict(list)
    windows={w["shift"]:w for w in manifest["windows"]}
    shifts,segments,issues,personal = [],defaultdict(list),Counter(),defaultdict(Counter)
    levels=("policy","common")
    stage_progress=[]
    seen_shifts=set()
    with (out/"frames.jsonl").open(encoding="utf-8") as src:
        for shift, rows in groupby(map(json.loads,src),key=lambda row:row[0]):
            if shift in seen_shifts or shift not in windows:
                raise ValueError("unexpected/repeated shift group")
            seen_shifts.add(shift)
            values=defaultdict(list)
            seen_at_stamp=set()
            previous=""
            for _,stamp,entries in rows:
                if not windows[shift]["start"]<=stamp<windows[shift]["end"] or stamp<previous:
                    raise ValueError("non-temporal frame")
                if stamp!=previous:
                    seen_at_stamp.clear()
                previous=stamp
                signature=json.dumps(entries,separators=(",",":"))
                if signature in seen_at_stamp:
                    issues["duplicate_frames"]+=1
                    continue
                seen_at_stamp.add(signature)
                items=candidates(entries,orders,stamp,issues)
                baseline=rank(items)
                common={k:items[k] for k,_,_ in baseline}
                # Keep the original frame order for ties in every strategy.
                common={k:v for k,v in items.items() if k in common}
                for level,pool in zip(levels,(items,common),strict=True):
                    decisions=choose(pool,frame_key(shift,stamp,level,pool),personalized=level=="policy")
                    for name,key in decisions.items():
                        o=pool.get(key)
                        val=(key,gross(o)) if o else None
                        values[level,name].append(val)
                        all_values[level,name].append(val)
                        if o:
                            attributes[level,name].append((o["fare"],o["pickup_minutes"],o["trip_minutes"]))
                a,c=values["policy","A"][-1],values["policy","C"][-1]
                if a and c:
                    o=items[a[0]]
                    hour=int(stamp[11:13])//6*6
                    for segment in (f"date:{windows[shift]['date']}",f"hours:{hour:02}-{hour+5:02}",
                        "density:"+("1" if len(items)==1 else "2-5" if len(items)<=5 else "6+"),
                        "A_fare:"+("<500" if o["fare"]<500 else ">=500"),
                        "A_pickup:"+("<=5" if o["pickup_minutes"]<=5 else ">5")):
                        segments[segment].append((shift,c[1]-a[1]))
                active_modes=[(name,mode,{}) for name,mode in MODES.items()]
                if baseline and str(items[baseline[0][0]]["dropoff_area"]).isdigit():
                    active_modes.append(("destination_of_c",{},{"destination_zone":int(items[baseline[0][0]]["dropoff_area"])}))
                scores={k:value for k,value,_ in baseline}
                for name,mode,extra in active_modes:
                    selected=rank(items,mode,**extra)
                    matched=all(scores.get(k)==score and scorer.matches_pickup(mode,items[k])
                                and (not mode.get("min_fare") or price>=mode["min_fare"])
                                and scorer.work_area.matches(mode,items[k],scorer.work_area.DRIVER_START)
                                and scorer.matches_destination_zone(items[k],extra.get("destination_zone"))
                                for k,score,price in selected)
                    rec=personal[name]
                    rec.update(frames=1,selected=bool(selected),base_selected=bool(baseline),eligible=len(baseline),
                               filtered=len(baseline)-len(selected),violations=int(not matched))
                    if selected and baseline:
                        rec.update(joint=1,delta=selected[0][1]-baseline[0][1])
                issues["evaluated_frames"]+=1
                issues["valid_positions"]+=len(items)
            for level in levels:
                for target,base in [("C","A"),("C","B"),("C","E"),("D","C")]:
                    shifts.append(dict(shift=shift,date=windows[shift]["date"],level=level,target=target,baseline=base,
                                       **paired(values[level,target],values[level,base])))
            if len(seen_shifts) in (1,4,10):
                stage_progress.append(dict(windows=len(seen_shifts),frames=issues["evaluated_frames"],
                    positions=issues["valid_positions"],wall_s=time.perf_counter()-started,
                    cpu_s=time.process_time()-cpu,peak_rss=peak_rss()))
    def export(name,rows):
        rows=list(rows)
        if rows:
            with (out/f"{name}.csv").open("x",encoding="utf-8",newline="") as stream:
                writer=csv.DictWriter(stream,fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows(rows)
    stats=[]
    for (level,name),values in all_values.items():
        scores=[x[1] for x in values if x]
        attrs=attributes[level,name]
        stats.append(dict(level=level,strategy=name,frames=len(values),selected=len(scores),
            abstentions=len(values)-len(scores),coverage=ratio(len(scores),len(values)),
            abstention=ratio(len(values)-len(scores),len(values)),below_floor=ratio(sum(x<600 for x in scores),len(scores)),
            **distribution(scores,"gross"),**distribution([x[0] for x in attrs],"fare"),
            **distribution([x[1] for x in attrs],"pickup"),**distribution([x[2] for x in attrs],"trip")))
    export("strategy-results",stats)
    export("paired-comparison",(dict(level=level,target=target,baseline=base,
                                  **paired(all_values[level,target],all_values[level,base]))
        for level in levels for target,base in [("C","A"),("C","B"),("C","E"),("D","C")]))
    export("shift-results",shifts)
    export("segments",(dict(segment=seg,frames=len(v),shifts=len({s for s,_ in v}),**distribution([x for _,x in v],"delta"))
                       for seg,v in sorted(segments.items())))
    export("personalization",(dict(mode=name,frames=v["frames"],selected=v["selected"],base_selected=v["base_selected"],
         eligible=v["eligible"],filtered=v["filtered"],filtered_rate=ratio(v["filtered"],v["eligible"]),
         coverage_loss=ratio(v["base_selected"]-v["selected"],v["frames"]),
         joint=v["joint"],mean_paired_gross_delta=ratio(v["delta"],v["joint"]),violations=v["violations"],
         preference_match=1 if v["selected"] and not v["violations"] else None) for name,v in personal.items()))
    primary=[r["difference_median"] for r in shifts if (r["level"],r["target"],r["baseline"])==("policy","C","A")
             and r["difference_median"] is not None]
    dump(out/"summary.json",dict(source_commit=master["commit"],source_sha256=hashes,
        checkout=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip(),
        primary=dict(**distribution(primary,"shift_delta"),n=len(primary),positive=sum(x>0 for x in primary),
                     zero=sum(x==0 for x in primary),negative=sum(x<0 for x in primary)),
        counts=dict(issues),empty_windows=sorted(windows.keys()-seen_shifts),workers=1,app_provider_requests=0))
    dump(out/"resource-usage.json",dict(progress=stage_progress,peak_rss=peak_rss(),
        cpu_s=time.process_time()-cpu,wall_s=time.perf_counter()-started,
        output_bytes=sum(p.stat().st_size for p in out.glob("*.csv"))))


if __name__=="__main__":
    import re
    p=argparse.ArgumentParser()
    p.add_argument("--environment",required=True,choices=["local"])
    p.add_argument("--run-id",required=True)
    a=p.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,63}",a.run_id):
        p.error("invalid run id")
    run(Path(__file__).parent/"results"/a.run_id)
