"""Offline crossover pilot analysis. Inputs are pseudonymous CSVs."""
import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path
import random
import re
from statistics import median, quantiles
import sys
import time

sys.path.insert(0,str(Path(__file__).resolve().parents[2]/"scoring"))
from evaluator import peak_rss

SEED=7282026
SEQUENCES={"AX-BY":(("A","X"),("B","Y")), "BX-AY":(("B","X"),("A","Y")),
           "AY-BX":(("A","Y"),("B","X")), "BY-AX":(("B","Y"),("A","X"))}
TLX="mental_demand physical_demand temporal_demand performance effort frustration".split()
COUNTS=("wrong_order","wrong_bid","stale_action","critical_errors","screen_interactions",
        "taps","voice_commands","repeated_commands","clarification_count","moderator_help")
SCHEMAS={
    "participants":"participant_id experience_group taxi_usage_frequency taxi_app_experience voice_assistant_experience assigned_sequence consent_confirmed".split(),
    "task_results":"participant_id condition scenario_id task_id period started_at completed_at duration_ms status expected_action actual_action".split()+list(COUNTS),
    "recommendations":"participant_id condition scenario_id recommendation_id preference_match disposition rejection_reason".split(),
    "nasa_tlx":["participant_id","condition","period"]+TLX,
    "feedback":"participant_id condition question_id answer".split(),
}
STATUSES=("success","error","timeout","technical_failure","withdrawn","not_started")
TIME_TASKS={"01","02","03","04","07","08"}
B_QUESTIONS={f"B{i}" for i in range(1,6)}
SCALE_QUESTIONS={f"Q{i}" for i in range(1,6)}|B_QUESTIONS


def assignments():
    rng=random.Random(SEED)
    by_order=[["AX-BY","AY-BX"],["BX-AY","BY-AX"]]
    for items in by_order:
        rng.shuffle(items)
    rng.shuffle(by_order)
    block=[by_order[0][0],by_order[1][0],by_order[0][1],by_order[1][1]]
    return block+[block[0]]


def integer(value, label, lo=0, hi=None):
    if not re.fullmatch(r"[0-9]+",value or ""):
        raise ValueError(f"{label}: expected nonnegative integer")
    result=int(value)
    if result<lo or (hi is not None and result>hi):
        raise ValueError(f"{label}: out of range")
    return result


def raw_tlx(row):
    values=[]
    for name in TLX:
        value=row[name]
        rating=None if value=="" else integer(value,name,0,100)
        if rating is not None and rating%5:
            raise ValueError(f"{name}: use steps of 5")
        values.append(rating)
    return dict(zip(TLX,values)),None if None in values else sum(values)/6


def describe(values):
    if not values:
        return dict(n=0,median=None,iqr=None,min=None,max=None)
    q1,_,q3=quantiles(values,n=4,method="inclusive") if len(values)>1 else values*3
    return dict(n=len(values),median=median(values),iqr=q3-q1,min=min(values),max=max(values))


def ratio(a,b):
    return a/b if b else None


def analyze(folder, origin):
    meta=json.loads((folder/"dataset.json").read_text(encoding="utf-8-sig"))
    if meta != {"origin":origin,"performance_direction":"0_best_100_worst","allocation_seed":SEED}:
        raise ValueError("dataset origin, Performance anchors or allocation seed mismatch")
    people,seen,task_stats,tlx,ratings,recs={},defaultdict(set),defaultdict(list),{},defaultdict(dict),defaultdict(list)
    records=Counter()
    for label,columns in SCHEMAS.items():
        with (folder/f"{label}.csv").open(encoding="utf-8-sig",newline="") as src:
            reader=csv.reader(src,strict=True)
            if next(reader,None)!=columns:
                raise ValueError(f"{label}: unexpected header")
            for line,fields in enumerate(reader,2):
                try:
                    if len(fields)!=len(columns):
                        raise ValueError("wrong number of fields")
                    row=dict(zip(columns,fields))
                    pid=row["participant_id"]
                    records[label]+=1
                    if label=="participants":
                        prefix="S" if origin=="synthetic_fixture" else "P"
                        m=re.fullmatch(prefix+r"(0[1-5])",pid)
                        if not m or pid in people or row["consent_confirmed"]!="yes":
                            raise ValueError("invalid, duplicate or unconsented participant")
                        if any(row[k] not in choices for k,choices in {
                            "experience_group":{"under_1y","1_3y","over_3y","declined"},
                            "taxi_usage_frequency":{"weekly_or_more","less_than_weekly","declined"},
                            "taxi_app_experience":{"never","sometimes","often","declined"},
                            "voice_assistant_experience":{"never","sometimes","often","declined"}}.items()):
                            raise ValueError("invalid background category")
                        if row["assigned_sequence"]!=assignments()[int(m[1])-1]:
                            raise ValueError("sequence differs from allocation")
                        people[pid]=row["assigned_sequence"]
                        continue
                    condition=row["condition"]
                    if pid not in people or condition not in ("A","B"):
                        raise ValueError("unknown participant or condition")
                    sequence=SEQUENCES[people[pid]]
                    period,scenario=next((i,s) for i,(c,s) in enumerate(sequence,1) if c==condition)
                    if "period" in row and row["period"]!=str(period):
                        raise ValueError("period differs from allocation")
                    if "scenario_id" in row and row["scenario_id"]!=scenario:
                        raise ValueError("scenario differs from allocation")
                    extra=row.get("task_id",row.get("recommendation_id",row.get("question_id","")))
                    key=(pid,condition,extra)
                    if key in seen[label]:
                        raise ValueError("duplicate observation")
                    seen[label].add(key)
                    if label=="nasa_tlx":
                        tlx[pid,condition]=raw_tlx(row)
                    elif label=="task_results":
                        status=row["status"]
                        task=row["task_id"]
                        if task not in {f"{i:02}" for i in range(1,11)} or status not in STATUSES or not row["expected_action"]:
                            raise ValueError("invalid task, status or missing expected action")
                        start,stop,duration=(row[k] for k in ("started_at","completed_at","duration_ms"))
                        if status=="not_started":
                            if start or stop or duration or row["actual_action"]:
                                raise ValueError("unstarted task has evidence of execution")
                        else:
                            initial=integer(start,"started_at")
                            if status in ("success","error"):
                                elapsed=integer(duration,"duration_ms",0,90000)
                                if integer(stop,"completed_at")-initial!=elapsed or not row["actual_action"]:
                                    raise ValueError("inconsistent decision interval or missing action")
                            elif stop or duration:
                                raise ValueError("unfinished task has completion time")
                        metrics={name:integer(row[name],name) for name in COUNTS}
                        if metrics["taps"]>metrics["screen_interactions"] or metrics["repeated_commands"]>metrics["voice_commands"]:
                            raise ValueError("event count exceeds its parent count")
                        if status=="not_started" and any(metrics.values()):
                            raise ValueError("unstarted task has event counts")
                        task_stats[pid,condition].append((task,status,int(duration) if duration else None,metrics))
                    elif label=="recommendations":
                        if condition!="B" or not extra or row["preference_match"] not in ("yes","no","unknown"):
                            raise ValueError("invalid recommendation")
                        if row["disposition"] not in ("accepted","rejected","ignored") or (
                                row["disposition"]=="rejected" and not row["rejection_reason"].strip()):
                            raise ValueError("invalid disposition/reason")
                        recs[pid].append(row)
                    else:
                        if not row["answer"].strip() or extra not in SCALE_QUESTIONS|{"O1","O2","O3","O4","O5"}:
                            raise ValueError("invalid feedback")
                        if extra in B_QUESTIONS and condition!="B":
                            raise ValueError("assistant-only question in A")
                        ratings[pid,condition][extra]=integer(row["answer"],extra,1,5) if extra in SCALE_QUESTIONS else row["answer"]
                except (ValueError,TypeError) as error:
                    raise ValueError(f"{label}:{line}: {error}") from error

    participants=[]
    groups=defaultdict(list)
    for pid,seq in sorted(people.items()):
        row=dict(participant_id=pid,sequence=seq)
        a,b={t for t,s,ms,m in task_stats[pid,"A"] if t in TIME_TASKS and s=="success" and not m["moderator_help"]},{
            t for t,s,ms,m in task_stats[pid,"B"] if t in TIME_TASKS and s=="success" and not m["moderator_help"]}
        timing=a&b
        row["matched_timed_tasks"]=len(timing)
        comparable_tasks={t for t,s,_,_ in task_stats[pid,"A"] if s in ("success","error","timeout")}&{
            t for t,s,_,_ in task_stats[pid,"B"] if s in ("success","error","timeout")}
        row["matched_observed_tasks"]=len(comparable_tasks)
        for condition in ("A","B"):
            def put(key,value):
                row[f"{condition}_{key}"]=value
            period,scenario=next((i,s) for i,(c,s) in enumerate(SEQUENCES[seq],1) if c==condition)
            put("period",period)
            put("scenario",scenario)
            tasks=task_stats[pid,condition]
            status_counts=Counter(item[1] for item in tasks)
            put("registered_tasks",len(tasks))
            for status in STATUSES:
                put(f"status_{status}",status_counts[status])
            measured=[ms for t,s,ms,m in tasks if t in timing]
            put("decision_ms",median(measured) if measured else None)
            comparable=[(s,m) for t,s,_,m in tasks if t in comparable_tasks]
            put("success_rate",ratio(sum(s=="success" for s,_ in comparable),len(comparable)))
            for name in COUNTS:
                put(name,sum(m[name] for _,m in comparable) if comparable else None)
            scales,raw=tlx.get((pid,condition),({k:None for k in TLX},None))
            put("raw_tlx",raw)
            for name,value in scales.items():
                put(name,value)
            for name in sorted(SCALE_QUESTIONS):
                put(name,ratings[pid,condition].get(name))
        for name in ("decision_ms","raw_tlx","success_rate",*TLX,*COUNTS,*sorted(SCALE_QUESTIONS-B_QUESTIONS)):
            a,b=row[f"A_{name}"],row[f"B_{name}"]
            delta=b-a if a is not None and b is not None else None
            row[f"delta_{name}"]=delta
            if name in ("decision_ms","raw_tlx"):
                row[f"relative_{name}"]=ratio(delta,a) if delta is not None else None
            if delta is not None:
                groups[name].append(delta)
        rp=recs[pid]
        for disposition in ("accepted","rejected","ignored"):
            row[f"recommendations_{disposition}"]=sum(r["disposition"]==disposition for r in rp)
        for match in ("yes","no","unknown"):
            subset=[r for r in rp if r["preference_match"]==match]
            row[f"recommendations_match_{match}_n"]=len(subset)
            row[f"acceptance_match_{match}"]=ratio(sum(r["disposition"]=="accepted" for r in subset),len(subset))
        participants.append(row)
    summary={}
    for name in ("decision_ms","raw_tlx","success_rate",*TLX,*COUNTS,*sorted(SCALE_QUESTIONS-B_QUESTIONS)):
        values=groups[name]
        summary[name]=dict(**describe(values),incomplete=len(people)-len(values),
                           lower=sum(x<0 for x in values),equal=sum(x==0 for x in values),higher=sum(x>0 for x in values))
    diagnostics={}
    for dim in ("sequence","period","scenario"):
        buckets=defaultdict(list)
        for row in participants:
            for c in ("A","B"):
                key=(row["sequence"] if dim=="sequence" else row[f"{c}_{dim}"],c)
                buckets[key].append(row)
        diagnostics[dim]=[dict(group=key[0],condition=key[1],people=len(rows),
            decision_ms=describe([r[f"{key[1]}_decision_ms"] for r in rows if r[f"{key[1]}_decision_ms"] is not None]),
            raw_tlx=describe([r[f"{key[1]}_raw_tlx"] for r in rows if r[f"{key[1]}_raw_tlx"] is not None]),
            technical_failures=sum(r[f"{key[1]}_status_technical_failure"] for r in rows))
            for key,rows in sorted(buckets.items())]
    statuses={name:("DESCRIPTIVE" if summary[metric]["n"] else "NOT_EVALUABLE")
              for name,metric in (("ab","decision_ms"),("tlx","raw_tlx"))}
    assistant_feedback={name:describe([row[f"B_{name}"] for row in participants if row[f"B_{name}"] is not None])
                        for name in sorted(B_QUESTIONS)}
    return dict(origin=origin,real_participants=len(people) if origin=="real_observations" else 0,
                dataset_participants=len(people),records=dict(records),statuses=statuses,
                pairs=summary,diagnostics=diagnostics,assistant_feedback=assistant_feedback,participants=participants)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allocation",action="store_true")
    parser.add_argument("--input",type=Path)
    parser.add_argument("--origin",choices=["real_observations","synthetic_fixture"])
    parser.add_argument("--run-id")
    a=parser.parse_args()
    if a.allocation:
        for i,sequence in enumerate(assignments(),1):
            print(f"P{i:02},{sequence}")
        return
    if not a.input or not a.origin or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,63}",a.run_id or ""):
        parser.error("provide input, origin and unique run ID")
    start,cpu=time.perf_counter(),time.process_time()
    try:
        result=analyze(a.input,a.origin)
    except (ValueError,OSError,csv.Error) as error:
        parser.error(str(error))
    base=Path(__file__).resolve().parent
    out=base/"results"/a.origin/a.run_id
    out.mkdir(parents=True,exist_ok=False)
    participants=result.pop("participants")
    summary=json.dumps(result,ensure_ascii=False,indent=2)+"\n"
    (out/"summary.json").write_text(summary,encoding="utf-8")
    fields=list(participants[0]) if participants else ["participant_id","sequence","A_decision_ms","B_decision_ms",
          "delta_decision_ms","A_raw_tlx","B_raw_tlx","delta_raw_tlx"]
    with (out/"participants-summary.csv").open("x",encoding="utf-8",newline="") as dst:
        writer=csv.DictWriter(dst,fieldnames=fields)
        writer.writeheader()
        writer.writerows(participants)
    lines=[f"# Pilot / {a.run_id}",f"Origin: {a.origin}. Real participants: {result['real_participants']}.",
        "",f"A/B: {result['statuses']['ab']}. Raw TLX: {result['statuses']['tlx']}.",
        "", "| B−A | Pairs | Median | IQR | Min | Max | Lower / Equal / Higher |",
        "|---|---:|---:|---:|---:|---:|---:|"]
    for name,v in result["pairs"].items():
        lines.append(f"| {name} | {v['n']} | {v['median']} | {v['iqr']} | {v['min']} | {v['max']} | {v['lower']} / {v['equal']} / {v['higher']} |")
    (out/"report.md").write_text("\n".join(lines)+"\n",encoding="utf-8")
    resources=dict(wall_s=time.perf_counter()-start,cpu_s=time.process_time()-cpu,peak_rss_bytes=peak_rss(),
                   records=sum(result["records"].values()),
                   input_bytes=sum((a.input/name).stat().st_size for name in ["dataset.json",*(f"{k}.csv" for k in SCHEMAS)]),
                   output_bytes=sum(x.stat().st_size for x in out.iterdir()))
    (out/"resources.json").write_text(json.dumps(resources,indent=2)+"\n",encoding="utf-8")


if __name__=="__main__":
    main()
