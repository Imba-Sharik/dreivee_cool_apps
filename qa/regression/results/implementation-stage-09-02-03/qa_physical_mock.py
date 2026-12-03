"""Temporary, isolated Stage 9.2.3 microphone check. Audio is never stored."""
import json
import os
from pathlib import Path
from threading import Lock
from uuid import UUID

from django.http import FileResponse, JsonResponse

from config.settings import *

assert os.environ["POSTGRES_DB"] == "drivee_qa"
assert os.getenv("DRIVEE_AI_BUDGET_REQUIRED") == "1"
assert not any(os.getenv(key) for key in (
    "DRIVEE_AI_BUDGET_RUN", "DRIVEE_AI_LIVE_EGRESS", "GROQ_API_KEY", "OPENAI_API_KEY", "FISH_AUDIO_API_KEY"))

MIDDLEWARE = [*MIDDLEWARE, "qa_physical_mock.PhysicalMock"]
_guard = Lock()
_recording = None


def answer_trace(body, recording):
    """Report the answer request's own identifier without retaining its transcript."""
    request_id = None
    try:
        value = json.loads(body)["demo"]["request_id"]
        request_id = str(UUID(value))
    except (ValueError, KeyError, TypeError, AttributeError):
        pass
    return {"event": "mock_answer", "request_id": request_id,
            "matches_mock_recording": request_id is not None and request_id == recording}


class PhysicalMock:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        global _recording
        path = request.path
        if path == "/api/voice/readiness/" and request.method == "GET":
            return JsonResponse({"ready": _recording is None, "manual": True})
        if path == "/api/voice/wake-token/":
            return JsonResponse({"error": "wake_unavailable"}, status=404)
        if path == "/api/voice/transcribe/" and request.method == "POST":
            try:
                recording = str(UUID(request.headers.get("X-Voice-Recording", "")))
            except ValueError:
                return JsonResponse({"detail": "Missing recording ID"}, status=400)
            audio = request.FILES.get("audio")
            source = request.headers.get("X-Voice-Source")
            if source != "manual" or audio is None or not 0 < audio.size <= 10 * 1024 * 1024:
                print(json.dumps({"event": "mock_stt_rejected", "recording_id": recording, "source": source}), flush=True)
                return JsonResponse({"detail": "Invalid mock capture"}, status=400)
            with _guard:
                if _recording is not None:
                    print(json.dumps({"event": "mock_stt_extra", "recording_id": recording}), flush=True)
                    return JsonResponse({"detail": "Physical preflight allows one recording"}, status=409)
                _recording = recording
            print(json.dumps({"event": "mock_stt", "recording_id": recording, "source": source,
                              "audio_bytes": audio.size}), flush=True)
            return JsonResponse({"transcript": "Проверка микрофона", "model": "local-mock", "stt_latency_ms": 0})
        if path == "/api/voice/answer/" and request.method == "POST" and _recording:
            print(json.dumps(answer_trace(request.body, _recording)), flush=True)
            return JsonResponse({"status": "ok", "answer": "Я здесь.", "tts_text": "Я здесь."})
        if path == "/api/voice/synthesize/" and request.method == "POST" and _recording:
            print(json.dumps({"event": "mock_tts", "request_id": None}), flush=True)
            return FileResponse(Path("/qa-physical-reply.mp3").open("rb"), content_type="audio/mpeg")
        return self.get_response(request)
