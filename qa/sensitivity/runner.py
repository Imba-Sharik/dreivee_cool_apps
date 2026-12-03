"""Sequential sensitivity checks using the original scorer."""
import argparse
from collections import Counter
import csv
from fractions import Fraction
import hashlib
from itertools import combinations
import json
from math import ceil
from pathlib import Path
from statistics import median
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
QA = ROOT / "qa"
sys.path.insert(0, str(QA / "scoring"))
from evaluator import peak_rss
MASTER = "9bd4b6b02d64137d3b0f3cceda182a58cf397dc6"
THRESHOLDS = (400, 500, 600, 700, 800, 1000)
SCALES = (-30,-20,-10,-5,0,5,10,20,30)
MINUTES = (0,1,2,3,5,10,15,20,30)
TRIPS = (1,3,5,10,15,20,30,45,60)
DISTANCES = (100,300,500,1000,1500,2000,3000,5000,10000)


def oracle(order):
    return Fraction(60*order["fare"], max(1,order["pickup_minutes"]+order["trip_minutes"]))


def order(fare=300, pickup=5, trip=20, meters=1500, suggested=None, **extra):
    return dict(fare=fare, pickup_minutes=pickup, trip_minutes=trip, pickup_m=meters,
                counter_limit=S.counter_limit(fare, fare if suggested is None else suggested),
                pickup_area=None,dropoff_area=None,pickup_point=None,dropoff_point=None,**extra)


def sweeps():
    for scale in SCALES:
        yield "fare_pct",scale,order(fare=300*(100+scale)//100)
    for value in MINUTES:
        yield "pickup_min",value,order(pickup=value)
    for value in TRIPS:
        yield "trip_min",value,order(trip=value)
    for value in DISTANCES:
        yield "pickup_m",value,order(meters=value,pickup=max(1,ceil(value/333)))
    for fare, duration in [(599,60),(600,60),(601,60),(6009,601),(6010,601),(6011,601)]:
        yield "floor",f"{fare}/{duration}",order(fare,pickup=0,trip=duration)
    for meters in (0,332,333,334,665,666,667):
        yield "distance_rounding",meters,order(meters=meters,pickup=max(1,ceil(meters/333)))
    for seconds in (0,1,59,60,61,119,120,121):
        yield "trip_rounding",seconds,order(trip=max(1,ceil(seconds/60)))
    for speed in (250,333,500):
        for meters in (500,1500,3000):
            yield "hypothetical_speed",f"{speed}:{meters}",order(meters=meters,pickup=max(1,ceil(meters/speed)))


def preferences():
    start = S.work_area.DRIVER_START
    home = S.work_area.DISTRICTS["Центр"]["anchor"]
    mid = [(a+b)/2 for a,b in zip(start,home)]
    yes = order() | dict(pickup_area="Центр",dropoff_area="Центр",pickup_point=start,dropoff_point=mid)
    outside = yes | {"dropoff_area":"Сайсары"}
    for mode, candidate, expected in [
        ({"min_fare":v}, yes, v<=345) for v in (299,300,301,344,345,346)
    ] + [
        ({"max_pickup":v},yes,v>=5) for v in (4,5,6)
    ] + [
        ({"max_pickup_m":v},yes,v>=1500) for v in (1499,1500,1501)
    ] + [
        ({"work_area":"Центр"},yes,True),({"work_area":"Центр"},outside,False),
        ({"home_direction":"Центр"},yes,True),({"home_direction":"Центр"},order(),False),
        ({"home_direction":"Центр"},yes | {"dropoff_point":start},False),
        ({"max_pickup_m":1500},yes | {"pickup_m":None},False),
        ({"work_area":"Центр","home_direction":"Центр"},yes | {"dropoff_point":None},True),
        ({"min_fare":340,"max_pickup_m":1500,"max_pickup":5},yes,True),
        ({"min_fare":340,"max_pickup_m":1499,"max_pickup":5},yes,False),
        ({"work_area":"Центр"},order(),False),
    ]:
        yield mode,candidate,expected


def boundary_inputs():
    baseline = order()
    for name,value in [
        ("zero_price",{"fare":0}),("negative_price",{"fare":-1}),("zero_time",{"pickup_minutes":0,"trip_minutes":0}),
        ("negative_time",{"trip_minutes":-20}),("missing_price",{"fare":None}),("missing_distance",{"pickup_m":None}),
        ("missing_coordinates",{"pickup_point":None,"dropoff_point":None}),("huge_price",{"fare":2**31-1,"counter_limit":2**31-1}),
        ("wrong_type",{"trip_minutes":"twenty"})]:
        try:
            yield name, S.offer_terms(baseline | value, {}, None), ""
        except (TypeError,KeyError,ValueError) as exc:
            yield name, None, type(exc).__name__


def pairs():
    for percentage,pickup in [(-10,4),(0,5),(10,6),(10,4)]:
        yield "fare_pickup",order(300*(100+percentage)//100,pickup),{}
    for fare,trip in [(270,19),(300,20),(330,21),(330,19)]:
        yield "fare_trip",order(fare,trip=trip),{}
    for meters,minimum in [(1499,340),(1500,345),(1501,340),(1500,346)]:
        yield "distance_min_fare",order(meters=meters),{"max_pickup_m":1500,"min_fare":minimum}
    for fare,maximum in [(249,5),(250,4),(250,5),(251,6)]:
        yield "floor_max_pickup",order(fare),{"max_pickup":maximum}
    for fare,area in [(249,"Центр"),(250,"Центр"),(251,"Сайсары"),(251,"Центр")]:
        yield "zone_economics",order(fare) | {"pickup_area":"Центр","dropoff_area":area},{"work_area":"Центр"}
    for suggested,minimum in [(320,319),(320,320),(320,321),(400,345),(400,346)]:
        yield "preference_counteroffer",order(suggested=suggested),{"min_fare":minimum}


def historical():
    for folder in sorted((QA/"backtesting/fixtures/exp01").iterdir()):
        if not folder.is_dir():
            continue
        with (folder/"orders.csv").open(encoding="utf-8-sig",newline="") as stream:
            lookup = {}
            for row in csv.DictReader(stream):
                fare,secs = int(row["passenger_price"]),int(row["trip_duration_s"])
                if fare > 0 and secs > 0:
                    candidate = order(fare,trip=ceil(secs/60),suggested=int(row["recommended_price"] or fare))
                    lookup.setdefault(row["order_id"], (row["created_ts"],candidate | {
                        "pickup_area":row["from_zone"],"dropoff_area":row["to_zone"]}))
        with (folder/"feed_snapshots.csv").open(encoding="utf-8-sig",newline="") as stream:
            for index,row in enumerate(csv.DictReader(stream),1):
                candidates = {}
                for key,meters in zip(row["order_ids"].split(";"),row["pickup_m"].split(";"),strict=True):
                    if key not in lookup or lookup[key][0] > row["ts"]:
                        continue
                    distance = int(meters)
                    candidates[key] = lookup[key][1] | dict(pickup_m=distance,pickup_minutes=max(1,ceil(distance/333)))
                yield f"{folder.name}:{index}",candidates


def perturb(base, key, delta):
    changes = {}
    if key == "fare_pct":
        fare = (base["fare"]*(100+delta)+50)//100
        return base | dict(fare=fare,counter_limit=S.counter_limit(fare,fare))
    if key == "meters":
        distance = max(0,base["pickup_m"]+delta)
        changes.update(pickup_m=distance,pickup_minutes=max(1,ceil(distance/333)))
    else:
        changes[key] = max(1 if key=="trip_minutes" else 0,base[key]+delta)
    return base | changes


def top(rank):
    return rank[0][0] if rank else ""


def compare(before, after):
    a,b = [x[0] for x in before],[x[0] for x in after]
    left,right = set(a[:3]),set(b[:3])
    pos = {key:i for i,key in enumerate(b)}
    indices = [pos[key] for key in a if key in pos]
    inversions = sum(x>y for x,y in combinations(indices,2))
    return dict(stable=int(top(before)==top(after)),top3_num=len(left&right),top3_den=len(left|right),
                flips=inversions,pairs=len(indices)*(len(indices)-1)//2,abstain=int(not after),
                top_before=top(before),top_after=top(after))


def run(out):
    started,cpu = time.perf_counter(),time.process_time()
    counts = Counter()
    groups = {}
    thresholds = {v:Counter() for v in THRESHOLDS}
    historic_modes = {}
    differences = {}
    def emit(name, records):
        with (out/f"{name}.csv").open("x",encoding="utf-8",newline="") as stream:
            writer = None
            for record in records:
                if writer is None:
                    writer = csv.DictWriter(stream,fieldnames=list(record))
                    writer.writeheader()
                writer.writerow(record)
                counts[name] += 1

    def impact():
        for axis,value,candidate in sweeps():
            math_score = float(oracle(candidate))
            analytical = axis=="hypothetical_speed"
            actual = None if analytical else S.offer_terms(candidate,{},None)
            assert analytical or (actual is not None)==(math_score>=600)
            if actual:
                assert actual[0]==math_score
            rival = order(305)
            rank = [] if analytical else S.ranked_offers(["a","b"],{"a":candidate,"b":rival},{},None)
            yield dict(axis=axis,value=value,score_oracle=math_score,original_score=actual[0] if actual else None,
                       accepted=None if analytical else bool(actual),top=top(rank),
                       counter_limit=candidate["counter_limit"],delta=math_score-720,delta_pct=(math_score/720-1)*100,
                       floor_crossed=math_score<600,analytical=analytical)

    def personalization():
        origin = S.work_area.DRIVER_START
        for mode,candidate,wanted in preferences():
            actual = S.offer_terms(candidate,mode,origin)
            economic = float(oracle(candidate))
            assert bool(actual)==wanted
            assert not actual or actual[0]==economic
            yield dict(mode=json.dumps(mode,ensure_ascii=False),case=json.dumps(candidate,ensure_ascii=False),
                       expected=wanted,eligible=bool(actual),gross=economic,offer=actual[1] if actual else None,
                       attractive_excluded=int(economic>=600 and not actual),violation=0)
        if hasattr(S,"matches_destination_zone"):
            candidate = order() | {"dropoff_area":"29"}
            for zone in (None,29,30):
                ranked = S.ranked_offers(["a"],{"a":candidate},{},origin,destination_zone=zone)
                assert bool(ranked)==(zone!=30)
                yield dict(mode=f"destination_zone={zone}",case="synthetic numeric destination",expected=zone!=30,
                           eligible=bool(ranked),gross=720,offer=ranked[0][2] if ranked else None,
                           attractive_excluded=int(not ranked),violation=0)

    def stability():
        shifts = [(k,d) for k,values in (("fare_pct",(-10,-5,-1,1,5,10)),("pickup_minutes",(-1,1)),
                   ("trip_minutes",(-1,1)),("meters",(-100,100))) for d in values]
        synthetic = ((key,{str(i):order(fare) for i,fare in enumerate(fares)}) for key,fares in
                     [("wide",(500,300,251,200)),("close",(301,300,299,295)),("equal",(300,300,300,300)),
                      ("floor",(251,250,249,248))])
        from itertools import chain
        for frame,items in chain(synthetic,historical()):
            base = S.ranked_offers(items,items,{},None)
            if ":" in frame:
                ranked = sorted(((key,float(oracle(o))) for key,o in items.items()),key=lambda x:-x[1])
                assert [key for key,score in ranked if score>=600]==[x[0] for x in base]
                for limit,tally in thresholds.items():
                    keep = [(key,score) for key,score in ranked if score>=limit]
                    tally.update(frames=1,positions=len(items),eligible=len(keep),abstain=int(not keep),
                                 changed=int(top(keep)!=top(base)),score_sum=keep[0][1] if keep else 0)
                modes = [("min_fare_500",{"min_fare":500}),("pickup_1500m",{"max_pickup_m":1500}),
                         ("pickup_5min",{"max_pickup":5}),("named_zone",{"work_area":"Центр"}),
                         ("direction_without_coordinates",{"home_direction":"Центр"}),
                         ("combined",{"min_fare":500,"max_pickup_m":1500,"max_pickup":5})]
                for name, mode in modes:
                    after = S.ranked_offers(items,items,mode,S.work_area.DRIVER_START)
                    baseline_scores = {key:score for key,score,_ in base}
                    violations = sum(score!=baseline_scores.get(key) for key,score,_ in after)
                    assert not violations
                    historic_modes.setdefault(name,Counter()).update(frames=1,attractive=len(base),
                        excluded=len(base)-len(after),recommended=int(bool(after)),
                        changed=int(top(after)!=top(base)),violations=violations)
                if hasattr(S,"matches_destination_zone") and base:
                    zone = int(items[top(base)]["dropoff_area"])
                    after = S.ranked_offers(items,items,{},None,destination_zone=zone)
                    assert top(after)==top(base)
                    historic_modes.setdefault("master_destination_of_baseline_top",Counter()).update(
                        frames=1,attractive=len(base),excluded=len(base)-len(after),recommended=1,changed=0,violations=0)
            target = top(base) or next(iter(items),None)
            if target is None:
                continue
            for axis,delta in shifts:
                candidate = perturb(items[target],axis,delta)
                changed = items | {target:candidate}
                after = S.ranked_offers(changed,changed,{},None)
                row = compare(base,after)
                tag = ("exp01" if ":" in frame else "synthetic",axis,delta)
                agg = groups.setdefault(tag,Counter())
                agg.update(n=1,**{k:v for k,v in row.items() if isinstance(v,int)})
                score_delta=float(oracle(candidate)-oracle(items[target]))
                differences.setdefault(tag,[]).append(score_delta)
                crossed=int((oracle(candidate)>=600)!=(oracle(items[target])>=600))
                agg.update(crossed=crossed)
                yield dict(frame=frame,axis=axis,delta=delta,score_delta=score_delta,crossed=crossed,**row)

    emit("parameter-impact",impact())
    emit("personalization",personalization())
    def boundary():
        for name,value,error in boundary_inputs():
            yield dict(case=name,result=value,exception=error)
        for fare,suggested,expected in [(301,0,346),(301,301,346),(301,310,310),(301,1000,346)]:
            actual=S.counter_limit(fare,suggested)
            assert actual==expected
            yield dict(case=f"ceiling_{fare}_{suggested}",result=actual,exception="")
        items={"a":order(),"b":order()}
        for name,ids in [("empty",[]),("duplicate",["a","a"]),("tie",["b","a"]),("unknown",["missing"])]:
            yield dict(case=name,result=S.ranked_offers(ids,items,{},None),exception="")
        state=dict(visible=["a","b"],feed_ids=["a"],orders={"b":{"notification_expires_at_ms":5}},dismissed_notices={"b":5})
        assert S.available_order_ids(state)==["a"]
        yield dict(case="dismissed_notice",result=S.available_order_ids(state),exception="")
        state["dismissed_notices"]={}
        yield dict(case="unrefreshed_expired_notice",result=S.available_order_ids(state),exception="")
    emit("boundary-results",boundary())
    def matrix():
        for name,candidate,mode in pairs():
            got = S.offer_terms(candidate,mode,None)
            if got:
                assert got[0]==float(oracle(candidate)) and got[1]<=candidate["counter_limit"]
            table = {"target":candidate,"fallback":order(270,pickup=4,meters=900) | {"pickup_area":"Центр","dropoff_area":"Центр"}}
            yield dict(pair=name,order=json.dumps(candidate,ensure_ascii=False),mode=json.dumps(mode,ensure_ascii=False),
                       eligible=bool(got),gross=float(oracle(candidate)),bid=got[1] if got else None,
                       top=top(S.ranked_offers(table,table,mode,None)))
    emit("sensitivity-matrix",matrix())
    emit("ranking-stability",stability())
    def ratio(a,b):
        return a/b if b else None
    emit("stability-summary",(dict(source=source,axis=axis,delta=delta,n=v["n"],stable=ratio(v["stable"],v["n"]),
         decision_change=1-ratio(v["stable"],v["n"]),top3_jaccard=ratio(v["top3_num"],v["top3_den"]),
         rank_flip=ratio(v["flips"],v["pairs"]),abstention=ratio(v["abstain"],v["n"]),
         crossed=ratio(v["crossed"],v["n"]),median_score_delta=median(differences[(source,axis,delta)]))
         for (source,axis,delta),v in groups.items()))
    emit("hypothetical-thresholds",(dict(threshold=n,frames=v["frames"],positions=v["positions"],
        eligible=ratio(v["eligible"],v["positions"]),rejected=1-ratio(v["eligible"],v["positions"]),
        abstention=ratio(v["abstain"],v["frames"]),changed=ratio(v["changed"],v["frames"]),
        mean_selected_gross=ratio(v["score_sum"],v["frames"]-v["abstain"])) for n,v in thresholds.items()))
    emit("historical-personalization",(dict(mode=name,**dict(v),excluded_rate=ratio(v["excluded"],v["attractive"]),
         abstention=1-ratio(v["recommended"],v["frames"])) for name,v in historic_modes.items()))
    info = dict(counts=dict(counts),sha=SHA,workers=1,provider_requests=0,
                historical_frames=thresholds[600]["frames"],historical_positions=thresholds[600]["positions"],
                source_files=source_hashes(),historical_input_bytes=sum(
                    p.stat().st_size for p in (QA/"backtesting/fixtures/exp01").glob("*/*.csv")))
    (out/"summary.json").write_text(json.dumps(info,indent=2)+"\n",encoding="utf-8")
    resources = dict(wall_s=time.perf_counter()-started,cpu_s=time.process_time()-cpu,
                     peak_rss_bytes=peak_rss(),output_bytes=sum(p.stat().st_size for p in out.iterdir()))
    (out/"resource-usage.json").write_text(json.dumps(resources,indent=2)+"\n",encoding="utf-8")


def source_hashes():
    root = Path(S.__file__).resolve().parents[2]
    paths = [root/"backend/voice"/n for n in ("order_scoring.py","work_area.py","demand.py","shift_planning.py","replay.py","final_replay.py","demo_api.py")]
    paths += [root/"frontend/app/shift/data"/n for n in ("yakutsk-districts.json","earnings-history.json","events.json")]
    return {p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in paths if p.is_file()}


def load_scorer(version):
    global S,SHA
    root = ROOT if version=="local" else Path(__file__).parent/"master"
    SHA = (subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
           if version=="local" else MASTER)
    sys.path.insert(0,str(root/"backend"))
    from voice import order_scoring
    S = order_scoring


if __name__=="__main__":
    import re
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version",required=True,choices=["local","master"])
    parser.add_argument("--environment",required=True,choices=["local"])
    parser.add_argument("--run-id",required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,63}",args.run_id):
        parser.error("invalid run id")
    load_scorer(args.version)
    output = Path(__file__).parent/"results"/args.run_id
    output.mkdir(parents=True,exist_ok=False)
    run(output)
