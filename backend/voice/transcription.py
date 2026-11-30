import os
from time import perf_counter

import httpx
import requests
from asgiref.sync import sync_to_async


STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MODEL = "whisper-large-v3-turbo"


class TranscriptionError(Exception):
    pass


class TranscriptionUnavailable(TranscriptionError):
    pass


def transcription_request():
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise TranscriptionUnavailable("Set GROQ_API_KEY in the Django process environment.")
    return {
        "headers": {"Authorization": f"Bearer {api_key}"},
        "data": {"model": MODEL, "language": "ru", "response_format": "json"},
    }


def transcribe(audio, filename):
    request = transcription_request()
    started = perf_counter()
    try:
        response = requests.post(
            STT_URL,
            files={"file": (filename, audio)},
            timeout=(5, 30),
            allow_redirects=False,
            **request,
        )
    except requests.RequestException:
        raise TranscriptionError("Could not reach Groq.") from None

    return transcription_result(response, started)


async def transcribe_async(audio, filename):
    request = transcription_request()
    content = await sync_to_async(audio.read, thread_sensitive=False)()
    started = perf_counter()
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(30, connect=5)) as client:
            response = await client.post(STT_URL, files={"file": (filename, content)}, **request)
    except httpx.HTTPError:
        raise TranscriptionError("Could not reach Groq.") from None
    return transcription_result(response, started)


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
