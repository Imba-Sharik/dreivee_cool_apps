import atexit
import os

import httpx
from asgiref.sync import sync_to_async


# One thread-safe connection pool per ASGI worker.
client = httpx.Client(timeout=httpx.Timeout(20, connect=5),
                      limits=httpx.Limits(max_keepalive_connections=10, keepalive_expiry=60))
atexit.register(client.close)


class SpeechSynthesisError(Exception):
    pass


class SpeechSynthesisUnavailable(SpeechSynthesisError):
    pass


class SpeechStream:
    """Relay MP3 bytes through ASGI without buffering the entire response."""

    def __init__(self, response):
        self.response = response
        self.chunks = response.iter_bytes(chunk_size=2048)
        self.first = next(self.chunks, None)
        if not self.first:
            raise SpeechSynthesisError("Fish Audio returned empty audio.")

    async def __aiter__(self):
        read_next = sync_to_async(next, thread_sensitive=False)
        try:
            yield self.first
            while (chunk := await read_next(self.chunks, None)) is not None:
                yield chunk
        finally:
            self.close()

    def close(self):
        self.response.close()


def synthesize(text):
    key = os.environ.get("FISH_AUDIO_API_KEY", "").strip()
    if not key:
        raise SpeechSynthesisUnavailable("Fish Audio is not configured.")
    url = os.environ.get("FISH_AUDIO_API_URL", "https://api.fish.audio/v1/tts")
    model = os.environ.get("FISH_AUDIO_MODEL", "s2.1-pro-free")
    reference_id = os.environ.get("FISH_AUDIO_REFERENCE_ID", "31774829874b4205ba61ea38d6e7f965")
    try:
        request = client.build_request(
            "POST", url,
            headers={"Authorization": f"Bearer {key}", "model": model},
            json={"text": text, "reference_id": reference_id, "format": "mp3",
                  "latency": "low", "chunk_length": 100, "min_chunk_length": 30},
        )
        response = client.send(request, stream=True)
    except httpx.HTTPError as exc:
        raise SpeechSynthesisError("Could not reach Fish Audio.") from exc
    content_type = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
    try:
        if response.status_code != 200 or not (content_type.startswith("audio/") or content_type == "application/octet-stream"):
            raise SpeechSynthesisError("Fish Audio did not return audio.")
        return SpeechStream(response)
    except (httpx.HTTPError, SpeechSynthesisError) as exc:
        response.close()
        raise SpeechSynthesisError("Fish Audio stream could not start.") from exc
