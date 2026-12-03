import io
import wave
from uuid import uuid4
from unittest.mock import patch
import django
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
django.setup()
client=Client()
replay="/api/demo/replay/"
catalog=client.get(replay)
assert catalog.status_code==200
first,second=catalog.json()[:2]
payload={"session":str(uuid4()),"shift_id":first["shift_id"],"manual_feed":True}
def post(endpoint,payload):
    return client.post(endpoint,payload,content_type="application/json")
opened=post(replay,payload)
assert opened.status_code==201
state=opened.json()["state"]
assert state["replay"]["start"]==first["start"] and state["replay"]["end"]==first["end"]
assert state["replay"]["start"] < state["replay"]["end"] and not state["completed_fares"]
url=replay+payload["session"]+"/"
assert client.get(url).status_code==200
assert post(replay,payload).status_code==200
assert post(replay,{**payload,"shift_id":second["shift_id"]}).status_code==409
assert post(replay,{"shift_id":9999999}).status_code==404
assert post(replay,{"session":"invalid","shift_id":first["shift_id"]}).status_code==400
assert client.post(replay,"{broken",content_type="application/json").status_code==400
print("catalog 200, new 201, snapshot and restore 200, unknown 404, UUID conflict 409, malformed input 400",flush=True)
feed=client.put(f"/api/demo/feed/{uuid4()}/").json()
url=replay+feed["session"]+"/"
before=client.get(url).json()["state"]
reject=post("/api/demo/command/",dict(session=feed["session"], revision=before["revision"],
            request_id=str(uuid4()),action="start",order="market"))
assert reject.status_code==200 and reject.json()["state"]["stage"]==before["stage"]
revision=reject.json()["state"]["revision"]
buffer=io.BytesIO()
with wave.open(buffer,"wb") as w:
    w.setparams((1,2,8000,0,"NONE","not compressed"))
    w.writeframes(b"\x00\x00"*80)
body=buffer.getvalue()
endpoint="/api/voice/transcribe/"
def upload(name,data):
    return client.post(endpoint,{"audio":SimpleUploadedFile(name,data)})
with patch("voice.views.transcribe_async",return_value={"transcript":"тест"}) as stt:
    assert upload("valid.wav",body).status_code==200
    assert upload("invalid.wav",b"bad").status_code==400
    assert upload("unsupported.txt",b"bad").status_code==415
    assert upload("large.webm",b"0"*(10*1024*1024+1)).status_code==413
    for _ in range(6):
        assert client.post(endpoint,{}).status_code==400
    assert client.post(endpoint,{}).status_code==429
    stt.assert_awaited_once()
assert client.get(url).json()["state"]["revision"]==revision
print("Audio limits: mock valid WAV 200, invalid WAV 400, large 413, format 415, request 11 429, unchanged revision",flush=True)
