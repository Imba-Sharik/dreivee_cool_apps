import atexit
import json
import os
from functools import lru_cache
from threading import Lock
from time import perf_counter

import httpx
import av
from asgiref.sync import sync_to_async

from .ai_budget import BudgetDenied, hooks
from .overlap import RATE, decoded_mono


STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MODEL = "whisper-large-v3-turbo"
MODEL_URL = f"https://api.groq.com/openai/v1/models/{MODEL}"
VOSK_MODEL = "vosk-model-small-ru-0.22"
SPEECHKIT_URL = "https://stt.api.cloud.yandex.net/speech/v1/stt:recognize"
SPEECHKIT_MAX_PCM_BYTES = 30 * RATE * 2

# Shared by the synchronous Django views in each worker.
client = httpx.Client(
    event_hooks=hooks("stt"),
    timeout=httpx.Timeout(30, connect=5),
    limits=httpx.Limits(max_keepalive_connections=10, keepalive_expiry=150),
)
atexit.register(client.close)
warmup_lock = Lock()
vosk_model_lock = Lock()
last_activity = float("-inf")


class TranscriptionError(Exception):
    pass


class TranscriptionUnavailable(TranscriptionError):
    pass


def uses_vosk():
    return os.getenv("STT_PROVIDER", "groq") == "vosk"


def speechkit_stream_enabled():
    return (os.getenv("STT_PROVIDER") == "speechkit" and os.getenv("DRIVEE_QA_MANUAL_VOICE") != "1"
            and bool(os.getenv("YANDEX_SPEECHKIT_API_KEY", "").strip()))


@lru_cache(maxsize=1)
def load_vosk():
    try:
        from vosk import KaldiRecognizer, Model, SetLogLevel

        SetLogLevel(-1)
        model = Model(os.getenv("VOSK_MODEL_PATH", f"/opt/voice-models/{VOSK_MODEL}"))
    except Exception as exc:
        raise TranscriptionUnavailable("Could not load the Vosk model.") from exc
    return model, KaldiRecognizer


def transcribe_vosk(audio):
    started = perf_counter()
    with vosk_model_lock:
        model, recognizer_type = load_vosk()
    recognizer = recognizer_type(model, RATE)
    parts = []
    try:
        for samples in decoded_mono(audio, "s16"):
            if recognizer.AcceptWaveform(samples.astype("<i2", copy=False).tobytes()):
                parts.append(json.loads(recognizer.Result())["text"])
        parts.append(json.loads(recognizer.FinalResult())["text"])
    except (av.FFmpegError, ValueError, IndexError) as exc:
        raise TranscriptionError("Vosk could not transcribe the audio.") from exc
    text = " ".join(part for part in parts if part).strip()
    if not text:
        raise TranscriptionError("Vosk returned an empty transcript.")
    return {"model": VOSK_MODEL, "transcript": text, "stt_latency_ms": round((perf_counter() - started) * 1000, 1)}


def warm_transcription():
    global last_activity
    if os.getenv("STT_PROVIDER") == "speechkit":
        return
    if uses_vosk():
        if vosk_model_lock.acquire(blocking=False):
            try:
                load_vosk()
            except TranscriptionUnavailable:
                pass
            finally:
                vosk_model_lock.release()
        return
    key = os.getenv("GROQ_API_KEY", "").strip()
    if not key or not warmup_lock.acquire(blocking=False):
        return
    try:
        if perf_counter() - last_activity < 60:
            return
        last_activity = perf_counter()
        client.get(os.getenv("GROQ_STT_MODEL_URL", MODEL_URL), headers={"Authorization": f"Bearer {key}"}, timeout=4)
    except (httpx.HTTPError, httpx.InvalidURL):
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


def transcribe_speechkit(audio):
    key = os.getenv("YANDEX_SPEECHKIT_API_KEY", "").strip()
    if not key:
        raise TranscriptionUnavailable("Set YANDEX_SPEECHKIT_API_KEY for SpeechKit.")

    started = perf_counter()
    pcm = bytearray()
    try:
        for samples in decoded_mono(audio, "s16"):
            pcm.extend(samples.astype("<i2", copy=False).tobytes())
            if len(pcm) > SPEECHKIT_MAX_PCM_BYTES:
                raise TranscriptionError("SpeechKit accepts recordings up to 30 seconds.")
    except (av.FFmpegError, ValueError, IndexError) as exc:
        raise TranscriptionError("Could not decode the SpeechKit recording.") from exc
    if not pcm:
        raise TranscriptionError("The SpeechKit recording is empty.")

    try:
        response = client.post(
            SPEECHKIT_URL,
            params={"lang": "ru-RU", "topic": "general", "format": "lpcm", "sampleRateHertz": RATE},
            headers={"Authorization": f"Api-Key {key}", "Content-Type": "application/octet-stream"},
            content=bytes(pcm),
        )
    except BudgetDenied as exc:
        raise TranscriptionUnavailable("Speech recognition is unavailable.") from exc
    except httpx.HTTPError as exc:
        raise TranscriptionError("Could not reach SpeechKit.") from exc
    if response.status_code != 200:
        raise TranscriptionError(f"SpeechKit transcription failed (HTTP {response.status_code}).")
    try:
        text = response.json()["result"]
    except (ValueError, KeyError, TypeError) as exc:
        raise TranscriptionError("SpeechKit returned an invalid response.") from exc
    if not isinstance(text, str) or not text.strip():
        raise TranscriptionError("SpeechKit returned an empty transcript.")
    return {"model": "yandex-speechkit", "transcript": text.strip(),
            "stt_latency_ms": round((perf_counter() - started) * 1000, 1)}


def transcribe(audio, filename):
    global last_activity
    if uses_vosk():
        return transcribe_vosk(audio)
    if os.getenv("STT_PROVIDER") == "speechkit":
        return transcribe_speechkit(audio)
    request = transcription_request()
    started = perf_counter()
    try:
        response = client.post(
            os.getenv("GROQ_STT_URL", STT_URL),
            files={"file": (filename, audio)},
            follow_redirects=False,
            **request,
        )
    except BudgetDenied as exc:
        raise TranscriptionUnavailable("Speech recognition is unavailable.") from exc
    except (httpx.HTTPError, httpx.InvalidURL):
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
