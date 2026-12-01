import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
import json
import logging
import os
import time
from uuid import UUID

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
import jwt
from vosk import KaldiRecognizer, Model, SetLogLevel

RATE = 16000
MAX_PCM = RATE * 2 * 4
PHRASE = "привет драйви"
REQUIRED_CLAIMS = ("iss", "aud", "sub", "iat", "exp", "jti")


def detect(model, pcm):
    recognizer = KaldiRecognizer(model, RATE)
    parts = []
    for offset in range(0, len(pcm), 3200):
        if recognizer.AcceptWaveform(pcm[offset:offset + 3200]):
            parts.append(json.loads(recognizer.Result())["text"])
    parts.append(json.loads(recognizer.FinalResult())["text"])
    return " ".join(" ".join(parts).casefold().split()) == PHRASE


@asynccontextmanager
async def lifespan(app):
    app.state.secret = os.environ.get("WAKE_JWT_SECRET", "")
    app.state.origins = {
        origin.strip() for origin in os.environ.get("WAKE_ORIGINS", "").split(",")
        if origin.strip()
    }
    app.state.model = None
    app.state.connections = 0
    app.state.subjects = set()
    app.state.used_tokens = {}
    with ThreadPoolExecutor(max_workers=2) as pool:
        app.state.pool = pool
        if len(app.state.secret.encode()) >= 32 and app.state.origins and "*" not in app.state.origins:
            try:
                SetLogLevel(-1)
                model = Model(os.environ.get("WAKE_MODEL_PATH", "/model"))
                for word in PHRASE.split():
                    if model.vosk_model_find_word(word) < 0:
                        raise ValueError("Wake word missing from model vocabulary")
                KaldiRecognizer(model, RATE)
                app.state.model = model
            except Exception:
                logging.getLogger(__name__).exception("Vosk model failed to initialize")
        else:
            logging.getLogger(__name__).error("Configure WAKE_JWT_SECRET and WAKE_ORIGINS")
        yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    if app.state.model is None:
        return JSONResponse({"status": "unavailable"}, status_code=503)
    return {"status": "ready"}


async def receive(socket, timeout):
    if timeout <= 0:
        raise TimeoutError
    event = await asyncio.wait_for(socket.receive(), timeout)
    if event["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(event["code"])
    if event.get("bytes") is not None:
        return event["bytes"]
    raw = event.get("text", "")
    if len(raw) > 4096:
        raise ValueError("Control message too large")
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError("Expected object")
    return obj


def authenticate(state, msg):
    if not isinstance(msg, dict) or msg.get("type") != "auth" or not isinstance(msg.get("token"), str):
        raise ValueError("Expected auth")
    claims = jwt.decode(
        msg["token"], state.secret, algorithms=["HS256"], issuer="drive-assist",
        audience="drivee-wake-word", options={"require": REQUIRED_CLAIMS},
    )
    issued, expiry = claims["iat"], claims["exp"]
    subject, token_id = claims["sub"], claims["jti"]
    if type(issued) is not int or type(expiry) is not int or not 0 < expiry - issued <= 300:
        raise ValueError("Invalid token lifetime")
    if not all(isinstance(value, str) and 0 < len(value) <= 128 for value in (subject, token_id)):
        raise ValueError("Invalid identity")
    now = time.time()
    state.used_tokens = {key: until for key, until in state.used_tokens.items() if until > now}
    if token_id in state.used_tokens or subject in state.subjects or len(state.used_tokens) >= 4096:
        raise ValueError("Token unavailable")
    state.used_tokens[token_id] = expiry
    return subject, expiry


@app.websocket("/ws/wake/v1")
async def wake(socket: WebSocket):
    state = app.state
    if (
        state.model is None or state.connections >= 4
        or socket.headers.getlist("origin") not in ([origin] for origin in state.origins)
    ):
        await socket.close(code=1008)
        return
    state.connections += 1
    subject = None
    try:
        await socket.accept()
        try:
            subject, expires = authenticate(state, await receive(socket, 5))
        except (jwt.InvalidTokenError, ValueError, TypeError, TimeoutError):
            await socket.close(code=1008)
            return
        state.subjects.add(subject)
        await socket.send_json({
            "type": "ready", "protocol": 1, "sample_rate": RATE,
            "format": "pcm_s16le", "channels": 1, "max_segment_ms": 4000,
        })
        await serve(socket, expires, state)
    except WebSocketDisconnect:
        pass
    except (TimeoutError, ValueError):
        await socket.close(code=1008)
    finally:
        state.connections -= 1
        if subject is not None:
            state.subjects.remove(subject)


async def serve(socket, expires, state):
    segment_id = None
    buffer = bytearray()
    deadline = None
    window_start = time.monotonic()
    messages = 0
    while True:
        now = time.monotonic()
        timeout = min(60, expires - time.time())
        if deadline is not None:
            timeout = min(timeout, deadline - now)
        msg = await receive(socket, timeout)
        now = time.monotonic()
        if expires <= time.time() or (deadline is not None and now >= deadline):
            raise TimeoutError
        if now - window_start >= 1:
            window_start, messages = now, 0
        messages += 1
        if messages > 100:
            raise ValueError("Message rate exceeded")
        if isinstance(msg, bytes):
            if segment_id is None or not 640 <= len(msg) <= 3200 or len(msg) % 2:
                raise ValueError("Invalid PCM frame")
            if len(buffer) + len(msg) > MAX_PCM:
                raise ValueError("Segment too large")
            buffer.extend(msg)
            continue
        kind = msg.get("type")
        if kind == "ping":
            await socket.send_json({"type": "pong"})
            continue
        value = msg.get("segment_id")
        if not isinstance(value, str) or len(value) != 36 or str(UUID(value)) != value:
            raise ValueError("Invalid segment ID")
        if kind == "speech.start" and segment_id is None:
            segment_id = value
            deadline = now + 6
            continue
        if value != segment_id:
            raise ValueError("Unexpected segment ID")
        if kind == "speech.end" and buffer:
            future = asyncio.get_running_loop().run_in_executor(state.pool, detect, state.model, bytes(buffer))
            done, _ = await asyncio.wait({future}, timeout=max(0, min(deadline - now, expires - time.time())))
            if not done:
                await socket.close(code=1008)
                # Keep the connection slot reserved until the decode actually completes.
                await future
                return
            if expires <= time.time():
                raise TimeoutError
            result = "wake.detected" if future.result() else "wake.not_detected"
        elif kind == "speech.cancel":
            result = "speech.cancelled"
        else:
            raise ValueError("Invalid segment transition")
        await socket.send_json({"type": result, "segment_id": value})
        segment_id, deadline = None, None
        buffer.clear()
