"""Stage 9 evidence on the existing isolated Compose database."""
import json
import os
from time import perf_counter_ns
from unittest.mock import patch
from uuid import uuid4

import django
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext

assert os.environ["POSTGRES_DB"] == "drivee_qa"
assert os.environ["DRIVEE_AI_BUDGET_REQUIRED"] == "1"
assert not any(os.getenv(k) for k in (
    "DRIVEE_AI_BUDGET_RUN", "OPENAI_API_KEY", "GROQ_API_KEY", "FISH_AUDIO_API_KEY"))
django.setup()
from voice.models import DemoRide

client = Client()
results = []
with patch("voice.demo_api.time.time", return_value=10000) as clock:
    for future in (904, 905):
        clock.return_value = 10000
        files = {
            "feed_snapshots": "ts,order_ids,pickup_m\n2025-12-03 09:00:00,901;902,300;5800\n"
            f"2025-12-03 09:00:30,{future},600\n2025-12-03 09:11:00,,\n",
            "smart_notifications": "sent_ts,order_id,pickup_m,price\n2025-12-03 09:00:05,903,250,460\n",
            "orders": "order_id,created_ts,from_zone,to_zone,passenger_price,recommended_price,trip_duration_s\n"
            "901,2025-12-03 08:59:00,20,29,610,645,660\n"
            "902,2025-12-03 08:59:00,20,24,370,399,2100\n"
            "903,2025-12-03 08:59:00,24,29,460,490,700\n"
            f"{future},2025-12-03 09:00:30,29,20,{future},1000,510\n",
        }
        upload = client.post("/api/demo/replay/final/", {
            name: SimpleUploadedFile(name + ".csv", value.encode()) for name, value in files.items()
        })
        assert upload.status_code == 201, upload.content[:300]
        opened = upload.json()
        session = opened["session"]
        state = opened["state"]
        assert state["feed_ids"] == ["901", "902"] and str(future) not in state["orders"]
        url = f"/api/demo/replay/{session}/"
        assert Client().get(url).status_code == 404
        request = dict(session=session, revision=state["revision"], request_id=str(uuid4()))
        advice = client.post("/api/demo/recommendation/", request, content_type="application/json")
        assert advice.status_code == 200 and advice.json()["order"] == "901", advice.content[:300]
        results.append(advice.json())
        clock.return_value = 10030
        assert client.get(url).json()["state"]["feed_ids"] == [str(future)]
        clock.return_value = 10675
        assert client.get(url).json()["state"]["replay_ended"]
    assert results[0] == results[1]
print(json.dumps({"scenario": "equal_prefix", "recommendation": "901", "future_orders": [904,905],
                  "authorization": 404, "boundary_checked": True}))

session = client.put(f"/api/demo/feed/{uuid4()}/").json()["session"]
url = f"/api/demo/replay/{session}/"
snapshot = client.get(url).json()["state"]
durations = []
with CaptureQueriesContext(connection) as queries:
    for _ in range(10):
        start = perf_counter_ns()
        assert client.get(url).status_code == 200
        durations.append((perf_counter_ns()-start)/1e6)
assert len(queries) == 10
print(json.dumps({"scenario": "snapshot", "selects": len(queries), "p50_ms": sorted(durations)[4]}))

command = dict(session=session, revision=snapshot["revision"], request_id=str(uuid4()), action="shift_pause")
def send(payload):
    if payload["action"] == "shift_pause":
        context = {key: value for key, value in payload.items() if key != "action"}
        reply = client.post("/api/voice/answer/", dict(demo=context, transcript="Пауза в смене"),
                            content_type="application/json")
    else:
        reply = client.post("/api/demo/command/", payload, content_type="application/json")
    assert reply.status_code == 200, reply.content[:300]
    return reply.json()
state = send(command)["state"]
assert state["work_state"] == "paused"
for index in range(34):
    state = send(dict(command, revision=state["revision"], request_id=str(uuid4()),
                      action="smart_enable" if index % 2 == 0 else "shift_pause"))["state"]
state = send(dict(command, revision=state["revision"], request_id=str(uuid4()), action="smart_enable"))["state"]
receipts = DemoRide.objects.get(pk=session).state["command_receipts"]
assert len(receipts) == 32 and command["request_id"] not in {r["id"] for r in receipts}
duplicate = send(command)
assert "изменилось" in duplicate["answer"], duplicate["answer"]
assert duplicate["state"]["revision"] == state["revision"]
assert duplicate["state"].get("work_state") == state.get("work_state")
print(json.dumps({"scenario":"evicted_receipt_original_revision", "receipts": 32, "mutation": False}))
