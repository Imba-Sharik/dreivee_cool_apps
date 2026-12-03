from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

import django
from django.core.files.uploadedfile import SimpleUploadedFile
from django.http import HttpResponse
from django.test import Client

django.setup()
from voice.models import DemoRide
from voice.session_access import COOKIE, COOKIE_SALT
from voice.transcription import TranscriptionError

session = uuid4()
owner = uuid4()
ride = DemoRide.objects.create(pk=session, owner=owner, state={})
response = HttpResponse()
response.set_signed_cookie(COOKIE, str(owner), salt=COOKIE_SALT)
cookie = response.cookies[COOKIE].value
recording = str(uuid4())
start = Barrier(2)

def post():
    client = Client()
    client.cookies[COOKIE] = cookie
    start.wait(timeout=5)
    return client.post("/api/voice/transcribe/", {"audio": SimpleUploadedFile("voice.webm", b"fixture")},
                       HTTP_X_VOICE_RECORDING=recording, HTTP_X_VOICE_SOURCE="manual").status_code

with (patch.dict("os.environ", {"DRIVEE_QA_MANUAL_VOICE": "1"}),
      patch("voice.views.ai_budget.run_id", return_value=session),
      patch("voice.views.ai_budget.remaining", return_value=5),
      patch("voice.views.transcribe_async", side_effect=TranscriptionError("fixture")) as stt,
      ThreadPoolExecutor(max_workers=2) as senders):
    one, two = senders.submit(post), senders.submit(post)
    statuses = sorted([one.result(timeout=10), two.result(timeout=10)])
    assert statuses == [409, 502], statuses
    stt.assert_awaited_once()
ride.refresh_from_db()
assert ride.state["qa_manual_stt_attempts"] == 1
assert ride.state["qa_manual_recordings"] == [recording]
print("Two concurrent requests, one recording ID: 409 duplicate, 502 mock failure, one admission and one STT mock invocation")
