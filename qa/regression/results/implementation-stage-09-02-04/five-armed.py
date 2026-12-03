"""Exercise the actual QA admission and Replay APIs with provider mocks only."""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from pathlib import Path
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

import django
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import Client

assert os.environ["POSTGRES_DB"] == "drivee_qa"
assert not any(os.getenv(k) for k in ("GROQ_API_KEY", "OPENAI_API_KEY", "FISH_AUDIO_API_KEY"))
django.setup()
from voice.models import AIRequestBudget, DemoRide

run = uuid4()
client = Client()
package = Path("/qa-e2e/fixtures/stage-05-01")
phrases = ("Найди выгодный заказ", "Возьми первый", "Ставь 500", "Я на месте", "Подведи итоги смены")
def post(path, body):
    response = client.post(path, body, content_type="application/json")
    assert response.status_code == 200, (path, response.status_code, response.content[:200])
    return response

def upload(recording_id, browser=client):
    return browser.post("/api/voice/transcribe/", {"audio": SimpleUploadedFile("voice.webm", b"fixture")},
                       HTTP_X_VOICE_RECORDING=str(recording_id), HTTP_X_VOICE_SOURCE="manual")

def ready():
    return client.get("/api/voice/readiness/").json()

flags = {"DRIVEE_QA_MANUAL_VOICE": "1", "DRIVEE_AI_BUDGET_RUN": str(run)}
AIRequestBudget.objects.create(pk=run, maximum=15, limits={"stt":5,"llm":5,"tts":5,"warmup":0,"embeddings":0})
with (patch.dict(os.environ, flags),
      patch("voice.views.transcription_configured", return_value=True),
      patch("voice.views.VoiceTranscriptionThrottle.rate", "60/min"),
      patch("voice.views.transcribe_async", side_effect=[{"transcript":p,"stt_latency_ms":0,"model":"mock"} for p in phrases]) as stt,
      patch("voice.views.synthesize", side_effect=lambda text: iter([b"mock mp3"])) as tts):
    response = client.post("/api/demo/replay/final/", {
        path.stem: SimpleUploadedFile(path.name, path.read_bytes()) for path in package.glob("*.csv")
    })
    assert response.status_code == 201
    opened = response.json()
    state = opened["state"]
    assert opened["session"] == str(run) and state["feed_ids"] == ["401","405"]

    def context(recording=None):
        return {"session":str(run),"revision":state["revision"],"request_id":str(recording or uuid4())}

    def action(name, **extra):
        global state
        state = post("/api/demo/command/", {**context(),"action":name,**extra}).json()["state"]

    for i, phrase in enumerate(phrases):
        assert ready() == {"ready":False,"manual":True}
        assert upload(uuid4()).status_code == 409
        assert stt.await_count == tts.call_count == i
        call_command("ai_budget","arm",str(run),stdout=StringIO())
        assert ready() == {"ready":True,"manual":True}
        rid = uuid4()
        if i == 0:
            barrier = Barrier(2)
            def race(recording):
                browser = Client()
                browser.cookies.update(client.cookies)
                barrier.wait(timeout=5)
                return recording, upload(recording, browser)
            with ThreadPoolExecutor(max_workers=2) as pool:
                responses = list(pool.map(race, (rid, uuid4())))
            assert sorted(res.status_code for _, res in responses) == [200, 409]
            rid, recorded = next(pair for pair in responses if pair[1].status_code == 200)
            print("Two concurrent distinct recording IDs: one accepted, one rejected", flush=True)
        else:
            recorded = upload(rid)
        assert recorded.status_code == 200 and recorded.json()["transcript"] == phrase
        assert ready() == {"ready":False,"manual":True}
        assert upload(rid).status_code == 409
        assert upload(uuid4()).status_code == (429 if i == 4 else 409)
        assert stt.await_count == i+1 and tts.call_count == i
        reply = post("/api/voice/answer/",{"transcript":phrase,"demo":context(rid)}).json()
        state = reply["state"]
        assert reply["status"] == "ok" and reply["answer"]
        audio = post("/api/voice/synthesize/", {"text":reply.get("tts_text") or reply["answer"]})
        assert b"".join(audio.streaming_content) == b"mock mp3"
        if i == 0:
            assert state["earnings"]["offer"] is None and state["stage"] == "offer"
            assert "401" in reply["answer"]
        elif i == 1:
            assert state["earnings"]["offer"] == {"order":"401","price":500}
            action("earnings_step")
            assert state["stage"] == "pickup"
            for step in ("arrive","start","finish","skip_rating"):
                action(step,order="401")
            assert state["visible"] == ["405"]
        elif i == 2:
            assert state["earnings"]["offer"] == {"order":"405","price":500}
            action("earnings_step")
            assert state["stage"] == "pickup" and state["order"] == "405"
        elif i == 3:
            assert state["stage"] == "waiting" and state["order"] == "405"
            for step in ("start","finish","skip_rating"):
                action(step,order="405")
        else:
            assert state["completed_fares"] == {"401":500,"405":500}
            assert "1000" in reply["answer"] or "1 000" in reply["answer"]
        print(json.dumps({"command":phrase,"recording_id":str(rid),"stt":stt.await_count,
                          "tts":tts.call_count,"unauthorized_uploads":"rejected"},ensure_ascii=False),flush=True)
    ride=DemoRide.objects.get(pk=run)
    assert ride.state["qa_manual_stt_attempts"] == 5 and not ride.state.get("qa_manual_stt_armed")
    assert AIRequestBudget.objects.get(pk=run).used == 0
