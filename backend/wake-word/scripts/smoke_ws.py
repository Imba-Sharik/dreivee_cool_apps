import argparse
import asyncio
import json
import os
import wave
from uuid import uuid4

from websockets.asyncio.client import connect


async def smoke(args):
    with wave.open(args.wav, "rb") as wav:
        if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth(), wav.getcomptype()) != (16000, 1, 2, "NONE"):
            raise ValueError("Expected 16 kHz, mono, PCM16 WAV")
        if not 0 < wav.getnframes() <= 64000:
            raise ValueError("Expected a segment up to four seconds")
        pcm = wav.readframes(wav.getnframes())
    segment_id = str(uuid4())
    async with asyncio.timeout(12), connect(args.url, origin=args.origin, proxy=None) as ws:
        await ws.send(json.dumps({"type": "auth", "token": os.environ["WAKE_TOKEN"]}))
        if json.loads(await ws.recv()).get("type") != "ready":
            raise RuntimeError("Service did not send ready")
        await ws.send(json.dumps({"type": "speech.start", "segment_id": segment_id}))
        for offset in range(0, len(pcm), 3200):
            chunk = pcm[offset:offset + 3200]
            await ws.send(chunk.ljust(640, b"\x00"))
        await ws.send(json.dumps({"type": "speech.end", "segment_id": segment_id}))
        result = json.loads(await ws.recv())
        if result != {"type": args.expect, "segment_id": segment_id}:
            raise RuntimeError(f"Unexpected result type {result.get('type')!r}")
        print(args.expect)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--origin", required=True)
    parser.add_argument("--wav", required=True)
    parser.add_argument("--expect", choices=["wake.detected", "wake.not_detected"], required=True)
    asyncio.run(smoke(parser.parse_args()))
