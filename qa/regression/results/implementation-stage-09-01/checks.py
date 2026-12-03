import json
from uuid import uuid4
from unittest.mock import patch
import django
from django.test import Client
django.setup()
from voice.models import DemoRide
from voice.order_scoring import offer_terms
from voice.work_area import DRIVER_START

candidate = dict(fare=610,pickup_minutes=1,trip_minutes=11,counter_limit=645,pickup_m=300)
assert offer_terms(candidate, {}, DRIVER_START) == (3050, 610)
assert offer_terms(candidate, {"min_fare":645,"max_pickup":2}, DRIVER_START) == (3050, 645)
assert 645*60/12 == 3225
assert offer_terms(candidate, {"min_fare":646}, DRIVER_START) is None
for field, value in (("trip_minutes",None),("fare",None),("trip_minutes",0)):
    assert offer_terms({**candidate,field:value}, {}, DRIVER_START) is None
print("scorer: gross 3050 in both modes; counter 645; implied counter gross 3225; filter 646 rejects",flush=True)

client = Client()
session = client.put(f"/api/demo/feed/{uuid4()}/").json()["session"]
url = f"/api/demo/replay/{session}/"
state = client.get(url).json()["state"]
payload = {"demo":{"session":session,"request_id":str(uuid4()),"revision":state["revision"]},"transcript":"Неопознанная фраза"}
def answer():
    return client.post("/api/voice/answer/",payload,content_type="application/json").json()
def interpret(*args):
    yield "working",{}
    return None, {"text":"Длинный ответ. "*1024,"tts_text":"Короткий ответ."}
with patch("voice.demo_api.interpret",side_effect=interpret) as route:
    first=answer()
    replay=answer()
    assert first==replay
    route.assert_called_once()
saved=DemoRide.objects.get(pk=session).state
receipt=saved["command_receipts"][-1]
size=len(json.dumps(receipt,ensure_ascii=False).encode())
assert len(first["answer"]) > 10000 and size > 10000
print(json.dumps({"long_answer_chars":len(first["answer"]),"receipt_bytes":size,"copies":len(saved["command_receipts"]),
                  "state_bytes":len(json.dumps(saved,ensure_ascii=False).encode())}),flush=True)
