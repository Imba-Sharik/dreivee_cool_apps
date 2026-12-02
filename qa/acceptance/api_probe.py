"""Bounded HTTP evidence against the isolated backend container only."""
import json
from pathlib import Path
import time
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from uuid import uuid4

BASE="http://127.0.0.1:8000"
count=0


def request(name,path,data=None,multipart=False):
    global count
    count+=1
    if count>24:
        raise RuntimeError("request budget reached")
    if multipart:
        chunks=[]
        boundary="qa103-local"
        for key,value in data.items():
            chunks.extend([f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"; filename="{key}.csv"\r\nContent-Type: text/csv\r\n\r\n'.encode(),value,b"\r\n"])
        body=b"".join(chunks)+f"--{boundary}--\r\n".encode()
        mime=f"multipart/form-data; boundary={boundary}"
    else:
        body=None if data is None else json.dumps(data).encode()
        mime="application/json"
    started=time.perf_counter()
    req=Request(BASE+path,body,{"Content-Type":mime,"Accept":"application/json"})
    try:
        response=urlopen(req,timeout=4)
    except HTTPError as exc:
        response=exc
    with response as r:
        raw=r.read(262144)
        obj=json.loads(raw) if raw else None
        print(json.dumps(dict(step=name,status=r.status,ms=round(1000*(time.perf_counter()-started),2),body=obj),
                         ensure_ascii=False),flush=True)
        return r.status,obj


def main():
    assert request("health","/api/health/")[0]==200
    files={p.stem:p.read_bytes() for p in Path("/qa-e2e/fixtures").glob("*.csv")}
    files["orders"]=files["orders"].replace(b",22,26,450",b",22,other,450")
    status,obj=request("import_other","/api/demo/replay/final/",files,multipart=True)
    assert status==201
    ctx=dict(session=obj["session"],revision=obj["state"]["revision"])
    assert request("resume_snapshot",f"/api/demo/replay/{ctx['session']}/")[0]==200
    def post(name,endpoint,**args):
        return request(name,endpoint,{**ctx,"request_id":str(uuid4()),**args})
    ep="/api/demo/recommendation/"
    s,o=post("matching_destination",ep,destination_zone=29)
    assert (s,o["order"])==(200,"401")
    assert post("no_matching_destination",ep,destination_zone=999999)[0]==204
    assert post("invalid_destination",ep,destination_zone=0)[0]==400
    assert post("malformed_order","/api/demo/command/",action="accept",order="bad-id")[0]==400
    def voice(name,phrase,**extra):
        status,body=request(name,"/api/voice/answer/",dict(demo={**ctx,"request_id":str(uuid4()),**extra},transcript=phrase))
        if body and body.get("state"):
            ctx["revision"]=body["state"]["revision"]
        return status,body
    for name,phrase in [("deterministic_recommend","Найди выгодный заказ"),
                        ("enable_earnings","Начинай работать"),("set_minimum","От 500")]:
        assert voice(name,phrase)[0]==200
    s,o=post("earnings_step_zone29","/api/demo/command/",action="earnings_step",destination_zone=29)
    assert s==200
    ctx["revision"]=o["state"]["revision"]
    post("stale_revision","/api/demo/command/",action="accept",order="401",revision=0)
    print(json.dumps(dict(requests=count,source="isolated_http",providers=0)))


if __name__=="__main__":
    main()
