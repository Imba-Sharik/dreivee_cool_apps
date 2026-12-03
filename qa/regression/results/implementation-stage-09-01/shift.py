import json
import os
from pathlib import Path
from uuid import uuid4

import django
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client

assert os.environ["POSTGRES_DB"] == "drivee_qa"
assert os.environ["DRIVEE_AI_BUDGET_REQUIRED"] == "1"
assert not any(os.getenv(k) for k in ("DRIVEE_AI_BUDGET_RUN", "OPENAI_API_KEY", "GROQ_API_KEY", "FISH_AUDIO_API_KEY"))
assert not any(line.split()[1] == "00000000" for line in Path("/proc/net/route").read_text().splitlines()[1:])
django.setup()
client = Client()
package = Path("/qa-e2e/fixtures/stage-09")
response = client.post("/api/demo/replay/final/", {
    p.stem: SimpleUploadedFile(p.name, p.read_bytes()) for p in package.glob("*.csv")
})
assert response.status_code == 201
opened = response.json()
state = opened["state"]
session = opened["session"]
url = f"/api/demo/replay/{session}/"
assert state["feed_ids"] == ["901", "902"]
print("import: 201, opening feed 901 and 902", flush=True)

def context():
    return dict(session=session, revision=state["revision"], request_id=str(uuid4()))

def call(label, *, transcript=None, action=None, payload=None, **extra):
    global state
    params = payload or {**context(), "action": action, **extra}
    if transcript:
        reply = client.post("/api/voice/answer/", dict(demo=context(), transcript=transcript),
                            content_type="application/json")
    else:
        reply = client.post("/api/demo/command/", params, content_type="application/json")
    assert reply.status_code == 200, (label, reply.status_code, reply.content[:150])
    parsed = reply.json()
    state = parsed["state"]
    print(json.dumps(dict(step=label, answer=parsed["answer"], stage=state["stage"],
                          revision=state["revision"], offer=state["earnings"]["offer"],
                          work=state.get("work_state"), fares=state.get("completed_fares")),
                     ensure_ascii=False), flush=True)
    return parsed

call("preferences", transcript="В область не беру")
assert state["earnings"]["city_only"]
reply = client.post("/api/demo/recommendation/", context(), content_type="application/json")
assert reply.status_code == 200 and reply.json()["order"] == "901"
advice = reply.json()
repeated = client.post("/api/demo/recommendation/", context(), content_type="application/json")
assert repeated.status_code == 200 and repeated.json() == advice
order = state["orders"]["901"]
assert order["fare"] == 610 and order["trip_minutes"] == 11 and order["pickup_m"] == 300
manual_gross = 610 * 60 / (order["pickup_minutes"] + 11)
print(json.dumps({"recommendation": "901", "result": advice, "manual_gross_per_hour": manual_gross,
                  "pickup_minutes": order["pickup_minutes"]}), flush=True)
call("auto proposal", transcript="Включи автоотклик")
assert not state["earnings"]["enabled"]
call("auto confirmation", transcript="От 610 рублей")
assert state["earnings"]["enabled"] and state["earnings"]["min_fare"] == 610
call("above simulator ceiling", action="bid", order="901", value=100000)
assert state["stage"] == "offer" and state["earnings"]["offer"] is None
before_bid = context()
call("bid", payload={**before_bid, "action":"bid", "order":"901", "value":610})
assert state["stage"] == "offer" and state["earnings"]["offer"] == {"order":"901","price":610}
polled = client.get(url).json()["state"]
assert polled["earnings"]["offer"] == state["earnings"]["offer"]
before_retry = state["revision"]
call("same bid retry", payload={**before_bid, "action":"bid", "order":"901", "value":610})
assert state["revision"] == before_retry and state["earnings"]["offer"]["order"] == "901"
call("stop auto-reply", transcript="Отключи автоотклики")
assert not state["earnings"]["enabled"] and state["earnings"]["offer"]["order"] == "901"
call("passenger chooses", action="earnings_step")
assert (state["stage"], state["order"], state["price"]) == ("pickup","901",610)
call("invalid transition", action="start", order="901")
assert state["stage"] == "pickup"
for action, expected in (("arrive","waiting"),("start","trip"),("finish","completed"),("skip_rating","offer")):
    call(action, action=action, order="901")
    assert state["stage"] == expected
assert state["completed_fares"] == {"901":610}
call("next step disabled", action="earnings_step")
assert state["earnings"]["offer"] is None
call("second bid", action="bid", order="902", value=370)
assert state["earnings"]["offer"] == {"order":"902","price":370}
call("second passenger chooses", action="earnings_step")
assert (state["stage"], state["order"], state["price"]) == ("pickup","902",370)
for action in ("arrive","start","finish"):
    call("second " + action, action=action, order="902")
call("rate five", action="rate", order="902", value=5)
assert state["stage"] == "offer"
assert state["completed_fares"] == {"901":610,"902":370}
call("pause", transcript="Пауза в смене")
assert state["work_state"] == "paused"
call("resume", action="smart_enable")
assert not state.get("work_state")
call("close", transcript="Закончить смену")
assert state["work_state"] == "ended"
assert "980" in call("summary", transcript="Подведи итоги смены")["answer"]
assert client.get(url).json()["state"]["completed_fares"] == {"901":610,"902":370}
assert Client().get(url).status_code == 404
print("reload snapshot: same fare and only owner, HTTP 404 in fresh client", flush=True)
