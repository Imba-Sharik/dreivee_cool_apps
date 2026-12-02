"""Run existing offline suites sequentially on Windows."""
import argparse
import csv
import ctypes
from ctypes import wintypes
import json
from pathlib import Path
import re
import shutil
import subprocess
import time

ROOT=Path(__file__).resolve().parents[2]
PY=ROOT/"data/experiments/.venv/Scripts/python.exe"


def windows_memory(process):
    class Counters(ctypes.Structure):
        _fields_=[("size",wintypes.DWORD),("faults",wintypes.DWORD)]+[
            (field,ctypes.c_size_t) for field in ("peak","ws","pp","p","np","n","page","peakpage")]
    p=ctypes.WinDLL("psapi").GetProcessMemoryInfo
    p.argtypes=[wintypes.HANDLE,ctypes.POINTER(Counters),wintypes.DWORD]
    c=Counters()
    c.size=ctypes.sizeof(c)
    return c.peak if p(int(process._handle),ctypes.byref(c),c.size) else None


def suites(node):
    py=str(PY)
    for name,paths in {
        "backtesting":["qa/backtesting/tests/scoring.test.mjs"],
        "guard":["qa/tests/environment-guard.test.mjs"],
        "ai_contract":["qa/ai_evaluation/tests/metrics.test.mjs","qa/ai_evaluation/tests/runner.test.mjs"],
    }.items():
        yield name,node,["--test","--test-concurrency=1",*paths],"local"
    yield "drivee",py,["-B","qa/scoring/evaluator.py","self-test"],"local"
    for name,path in {"strategy":"qa/experiments/strategy_comparison/tests",
        "user_study_tlx":"qa/research/user_study/tests","performance":"qa/performance/tests"}.items():
        yield name,py,["-B","-m","unittest","discover","-s",path,"-v"],"master scorer" if name=="strategy" else "local"
    code=("import sys,unittest; sys.path.insert(0,'qa/sensitivity'); import runner; "
          "runner.load_scorer(sys.argv[1]); sys.exit(not unittest.TextTestRunner(verbosity=2).run("
          "unittest.defaultTestLoader.discover('qa/sensitivity/tests')).wasSuccessful())")
    for variant in ("local","master"):
        yield f"sensitivity_{variant}",py,["-B","-c",code,variant],variant


def counts(content):
    result={k:0 for k in ("pass","fail","skip")}
    node=re.search(r"^# tests (\d+)",content,re.M)
    if node:
        for key in result:
            match=re.search(rf"^# {'skipped' if key=='skip' else key} (\d+)",content,re.M)
            if match:
                result[key]=int(match[1])
    else:
        matches=re.findall(r"^test_\w+ .*? \.\.\. (ok|FAIL|ERROR|skipped)\b",content,re.M)
        for status in matches:
            result["pass" if status=="ok" else "skip" if status=="skipped" else "fail"]+=1
    return result


def run(out,only=None):
    entries=[]
    missing={}
    started=time.perf_counter()
    for name,exe,args,version in suites(shutil.which("node")):
        if only and name!=only:
            continue
        row=dict(suite=name,version=version,status="BLOCKED",exit_code=None,wall_s=None,peak_ws_bytes=None,
                 passed=0,failed=0,not_applicable=0)
        entries.append(row)
        if not exe or not Path(exe).is_file():
            missing[name]="runtime missing"
            continue
        path=out/f"{name}.log"
        begin=time.perf_counter()
        with path.open("xb") as log:
            try:
                with subprocess.Popen([exe,*args],cwd=ROOT,stdout=log,stderr=subprocess.STDOUT) as proc:
                    try:
                        row["exit_code"]=proc.wait(timeout=45)
                        row["status"]="PASS" if row["exit_code"]==0 else "FAIL"
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        row["exit_code"]=proc.wait()
                        row["status"]="BLOCKED"
                        missing[name]="45 second timeout"
                    try:
                        row["peak_ws_bytes"]=windows_memory(proc)
                    except (AttributeError,OSError):
                        pass
            except OSError as exc:
                missing[name]=str(exc)
        row["wall_s"]=time.perf_counter()-begin
        c=counts(path.read_text(encoding="utf-8",errors="replace"))
        row.update(passed=c["pass"],failed=c["fail"],not_applicable=c["skip"])
        if row["status"]=="PASS" and not c["pass"]:
            row["status"]="FAIL"
    def dump(name,data):
        (out/name).write_text(json.dumps(data,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    sha=subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip()
    master=json.loads((ROOT/"qa/sensitivity/master-manifest.json").read_text())["commit"]
    dump("manifest.json",dict(local_sha=sha,scorer_snapshot=master,environment="local",timeout_s=45,workers=1))
    dump("summary.json",dict(suites=len(entries),missing=missing,
         suite_statuses={s:sum(e["status"]==s for e in entries) for s in ("PASS","FAIL","BLOCKED","NOT_RUN")},
         test_executions=sum(e["passed"]+e["failed"] for e in entries),
         passed=sum(e["passed"] for e in entries),failed=sum(e["failed"] for e in entries),
         not_applicable=sum(e["not_applicable"] for e in entries)))
    dump("resource-usage.json",dict(wall_s=time.perf_counter()-started,scope="per launched process, excludes descendants",suites=entries))
    with (out/"test-results.csv").open("x",encoding="utf-8",newline="") as stream:
        writer=csv.DictWriter(stream,fieldnames=list(entries[0]))
        writer.writeheader()
        writer.writerows(entries)
    return int(any(e["status"]!="PASS" for e in entries))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--environment",required=True,choices=["local"])
    parser.add_argument("--run-id",required=True)
    parser.add_argument("--only",choices=[s[0] for s in suites(shutil.which("node"))])
    a=parser.parse_args()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{2,63}",a.run_id):
        parser.error("invalid run ID")
    out=Path(__file__).parent/"results"/a.run_id
    out.mkdir(parents=True,exist_ok=False)
    return run(out,a.only)


if __name__=="__main__":
    raise SystemExit(main())
