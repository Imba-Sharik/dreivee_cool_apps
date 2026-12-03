"""Mock provider functions only. Keep real browser requests and admission views."""
import json
import os

from config.settings import *

assert os.environ["POSTGRES_DB"] == "drivee_qa"
assert os.getenv("DRIVEE_QA_MANUAL_VOICE") == "1"
assert not any(os.getenv(k) for k in (
    "OPENAI_API_KEY", "GROQ_API_KEY", "FISH_AUDIO_API_KEY", "DRIVEE_AI_LIVE_EGRESS"))

MIDDLEWARE = [*MIDDLEWARE, "qa_release_mock.ProviderMocks"]


class ProviderMocks:
    def __init__(self, get_response):
        from voice import views

        async def transcribe(audio, filename):
            print(json.dumps({"event": "stage_093_mock_stt", "audio_bytes": audio.size}), flush=True)
            return {"transcript": "Найди выгодный заказ", "model": "qa-mock", "stt_latency_ms": 0}

        def synthesize(text):
            print('{"event":"stage_093_mock_tts"}', flush=True)
            return iter([b"mock mp3"])

        views.transcription_configured = lambda: True
        views.transcribe_async = transcribe
        views.synthesize = synthesize
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)
