import atexit
import os
from threading import Lock
from time import perf_counter

import httpx
from asgiref.sync import sync_to_async

from .ai_budget import allowed_destination, hooks

STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MODEL = "whisper-large-v3-turbo"
MODEL_URL = f"https://api.groq.com/openai/v1/models/{MODEL}"

# Shared by the synchronous Django views in each worker.
client = httpx.Client(
    event_hooks=hooks("stt"),
    timeout=httpx.Timeout(30, connect=5),
    limits=httpx.Limits(max_keepalive_connections=10, keepalive_expiry=150),
)
atexit.register(client.close)
warmup_lock = Lock()
last_activity = float("-inf")


class TranscriptionError(Exception):
    pass


class TranscriptionUnavailable(TranscriptionError):
    pass


def transcription_configured():
    if not os.getenv("GROQ_API_KEY", "").strip():
        return False
    try:
        url = httpx.URL(os.getenv("GROQ_STT_URL", STT_URL))
    except httpx.InvalidURL:
        return False
    if os.getenv("DRIVEE_AI_LIVE_EGRESS") == "1":
        return allowed_destination("stt", url)
    return url.scheme in ("https", "http") and bool(url.host)


def warm_transcription():
    global last_activity
    key = os.getenv("GROQ_API_KEY", "").strip()
    if not key or not warmup_lock.acquire(blocking=False):
        return
    try:
        if perf_counter() - last_activity < 60:
            return
        last_activity = perf_counter()
        client.get(os.getenv("GROQ_STT_MODEL_URL", MODEL_URL), headers={"Authorization": f"Bearer {key}"}, timeout=4)
    except httpx.HTTPError:
        pass
    finally:
        warmup_lock.release()


def transcription_request():
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise TranscriptionUnavailable("Set GROQ_API_KEY in the Django process environment.")
    return {
        "headers": {"Authorization": f"Bearer {api_key}"},
        "data": {"model": MODEL, "language": "ru", "response_format": "json"},
    }


def transcribe(audio, filename):
    global last_activity
    request = transcription_request()
    started = perf_counter()
    try:
        response = client.post(
            os.getenv("GROQ_STT_URL", STT_URL),
            files={"file": (filename, audio)},
            follow_redirects=False,
            **request,
        )
    except httpx.HTTPError:
        raise TranscriptionError("Could not reach Groq.") from None

    last_activity = perf_counter()
    return transcription_result(response, started)


async def transcribe_async(audio, filename):
    return await sync_to_async(transcribe, thread_sensitive=False)(audio, filename)


def transcription_result(response, started):
    latency_ms = round((perf_counter() - started) * 1000, 1)
    if response.status_code != 200:
        raise TranscriptionError(f"Groq transcription failed (HTTP {response.status_code}).")
    try:
        text = response.json()["text"]
    except (ValueError, KeyError, TypeError):
        raise TranscriptionError("Groq returned an invalid response.") from None
    if not isinstance(text, str) or not text.strip():
        raise TranscriptionError("Groq returned an empty transcript.")
    return {"model": MODEL, "transcript": text.strip(), "stt_latency_ms": latency_ms}
