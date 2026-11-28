import os
from time import perf_counter

import requests


STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MODEL = "whisper-large-v3-turbo"


class TranscriptionError(Exception):
    pass


class TranscriptionUnavailable(TranscriptionError):
    pass


def transcribe(audio, filename):
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise TranscriptionUnavailable("Set GROQ_API_KEY in the Django process environment.")

    started = perf_counter()
    try:
        response = requests.post(
            STT_URL,
            headers={"Authorization": f"Bearer {api_key}"},
            files={"file": (filename, audio)},
            data={"model": MODEL, "language": "ru", "response_format": "json"},
            timeout=(5, 30),
            allow_redirects=False,
        )
    except requests.RequestException:
        raise TranscriptionError("Could not reach Groq.") from None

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
