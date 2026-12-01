"""Exercise a running local container with a private positive WAV fixture."""
import asyncio
from contextlib import AsyncExitStack
import json
import os
import sys
import time
from pathlib import Path
from uuid import uuid4
import wave

import jwt
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

URL = "ws://127.0.0.1:8000/ws/wake/v1"
ORIGIN = "https://drive-assist.ru"


def token(*, subject=None, duration=60, issued=None):
    now = int(time.time()) if issued is None else issued
    return jwt.encode({
        "iss": "drive-assist", "aud": "drivee-wake-word", "sub": subject or str(uuid4()),
        "iat": now, "exp": now + duration, "jti": str(uuid4()),
    }, os.environ["WAKE_JWT_SECRET"], algorithm="HS256")


def connection(origin=ORIGIN):
    return connect(URL, origin=origin, proxy=None)


async def receive(ws):
    return json.loads(await ws.recv())


async def auth(ws, credential):
    await ws.send(json.dumps({"type": "auth", "token": credential}))


async def authenticate(ws, credential=None):
    await auth(ws, credential or token())
    assert await receive(ws) == {
        "type": "ready", "protocol": 1, "sample_rate": 16000,
        "format": "pcm_s16le", "channels": 1, "max_segment_ms": 4000,
    }


async def control(ws, kind, segment_id):
    await ws.send(json.dumps({"type": kind, "segment_id": segment_id}))


async def expect_close(ws, code=1008):
    try:
        await ws.recv()
    except ConnectionClosed as error:
        assert error.rcvd and error.rcvd.code == code, error
    else:
        raise AssertionError("Expected WebSocket close")


async def segment(ws, pcm, expected):
    sid = str(uuid4())
    await control(ws, "speech.start", sid)
    for offset in range(0, len(pcm), 3200):
        await ws.send(pcm[offset:offset + 3200].ljust(640, b"\0"))
    await control(ws, "speech.end", sid)
    assert await receive(ws) == {"type": expected, "segment_id": sid}


async def denied(origin=ORIGIN):
    try:
        async with connection(origin):
            raise AssertionError("Unexpected upgrade")
    except InvalidStatus as error:
        assert error.response.status_code == 403


async def test(positive, negative):
    await denied("https://invalid.example")
    async with connection() as ws:
        await ws.send(bytes(640))
        await expect_close(ws)
    async with connection() as ws:
        await auth(ws, token(issued=int(time.time()) - 120))
        await expect_close(ws)
    async with connection() as ws:
        await expect_close(ws)
    subject = str(uuid4())
    original = token(subject=subject)
    async with connection() as ws:
        await authenticate(ws, original)
        async with connection() as duplicate:
            await auth(duplicate, token(subject=subject))
            await expect_close(duplicate)
        sid = str(uuid4())
        await control(ws, "speech.start", sid)
        await ws.send(bytes(640))
        await control(ws, "speech.cancel", sid)
        assert await receive(ws) == {"type": "speech.cancelled", "segment_id": sid}
        await ws.send('{"type":"ping"}')
        assert await receive(ws) == {"type": "pong"}
        start = time.perf_counter()
        await segment(ws, positive, "wake.detected")
        print(f"Positive WS round trip (batch, no mic): {(time.perf_counter() - start) * 1000:.0f} ms")
        await segment(ws, negative, "wake.not_detected")
    async with connection() as ws:
        await auth(ws, original)
        await expect_close(ws)
    for frame, count, code in ((bytes(3201), 1, 1008), (bytes(3200), 41, 1008), (bytes(32001), 1, 1009)):
        async with connection() as ws:
            await authenticate(ws)
            await control(ws, "speech.start", str(uuid4()))
            for _ in range(count):
                await ws.send(frame)
            await expect_close(ws, code)
    async with connection() as ws:
        await authenticate(ws, token(duration=2))
        await ws.send('{"type":"ping"}')
        assert await receive(ws) == {"type": "pong"}
        await expect_close(ws)
    async with AsyncExitStack() as stack:
        sockets = [await stack.enter_async_context(connection()) for _ in range(4)]
        await asyncio.gather(*(authenticate(ws) for ws in sockets))
        await denied()
        start = time.perf_counter()
        await asyncio.gather(*(segment(ws, positive, "wake.detected") for ws in sockets))
        print(f"Four simultaneous positive segments (batch): {(time.perf_counter() - start) * 1000:.0f} ms")
    async with connection() as ws:
        await authenticate(ws)
        await segment(ws, bytes(640), "wake.not_detected")
    print("WebSocket checks passed")


def read_pcm(path):
    with wave.open(str(path), "rb") as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (16000, 1, 2)
        assert 0 < wav.getnframes() <= 64000
        return wav.readframes(wav.getnframes())


async def main():
    async with asyncio.timeout(35):
        await test(*(read_pcm(Path(arg)) for arg in sys.argv[1:]))


if __name__ == "__main__":
    asyncio.run(main())
