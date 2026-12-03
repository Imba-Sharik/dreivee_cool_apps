"""One microphone utterance per socket. This endpoint only transcribes audio."""
import asyncio
import json
import logging
import os
from contextlib import suppress
from time import monotonic

import grpc
import httpx
import numpy as np
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.http import HttpRequest
from yandex.cloud.ai.stt.v3 import stt_pb2 as stt
from yandex.cloud.ai.stt.v3.stt_service_pb2_grpc import RecognizerStub

from .ai_budget import admit_request
from .overlap import RATE, needs_caution
from .transcription import speechkit_stream_enabled
from .views import VoiceTranscriptionThrottle


async def recognize(frames):
    options = stt.StreamingOptions(
        recognition_model=stt.RecognitionModelOptions(
            audio_format=stt.AudioFormatOptions(raw_audio=stt.RawAudio(
                audio_encoding=stt.RawAudio.LINEAR16_PCM, sample_rate_hertz=RATE, audio_channel_count=1)),
            language_restriction=stt.LanguageRestrictionOptions(
                restriction_type=stt.LanguageRestrictionOptions.WHITELIST, language_code=["ru-RU"]),
            text_normalization=stt.TextNormalizationOptions(
                text_normalization=stt.TextNormalizationOptions.TEXT_NORMALIZATION_ENABLED)),
        eou_classifier=stt.EouClassifierOptions(external_classifier=stt.ExternalEouClassifier()))

    async def requests():
        yield stt.StreamingRequest(session_options=options)
        while (frame := await frames.get()) is not None:
            yield stt.StreamingRequest(chunk=stt.AudioChunk(data=frame))
        yield stt.StreamingRequest(eou=stt.Eou())

    parts = []
    await database_sync_to_async(admit_request)("stt", httpx.Request("POST", "https://stt.api.cloud.yandex.net"))
    async with grpc.aio.secure_channel("stt.api.cloud.yandex.net:443", grpc.ssl_channel_credentials()) as channel:
        responses = RecognizerStub(channel).RecognizeStreaming(
            requests(), timeout=52, metadata=(("authorization", "Api-Key " + os.environ["YANDEX_SPEECHKIT_API_KEY"]),))
        async for response in responses:
            event = response.WhichOneof("Event")
            if event == "final" and response.final.alternatives:
                parts.append(response.final.alternatives[0].text)
            elif event == "final_refinement":
                refinement = response.final_refinement
                if 0 <= refinement.final_index < len(parts) and refinement.normalized_text.alternatives:
                    parts[refinement.final_index] = refinement.normalized_text.alternatives[0].text
    return " ".join(parts).strip()


class SpeechKitSocket(AsyncWebsocketConsumer):
    task = None

    async def connect(self):
        if not speechkit_stream_enabled():
            await self.close()
            return
        headers = dict(self.scope["headers"])
        address = self.scope["client"][0]
        if os.getenv("DJANGO_PRODUCTION") == "1":
            address = headers.get(b"x-drivee-client-ip", b"").decode("ascii") or address
        request = HttpRequest()
        request.user = None
        request.META["REMOTE_ADDR"] = address
        if not await asyncio.to_thread(VoiceTranscriptionThrottle().allow_request, request, None):
            await self.close()
            return
        self.frames = asyncio.Queue(maxsize=128)
        self.audio = bytearray()
        self.finished_at = None
        await self.accept()
        self.task = asyncio.create_task(self.run_stream())

    async def receive(self, text_data=None, bytes_data=None):
        if self.finished_at is not None or self.task.done():
            return
        if text_data == "end" and self.audio:
            self.finished_at = monotonic()
            frame = None
        elif bytes_data and len(bytes_data) <= 8192 and len(bytes_data) % 2 == 0:
            if len(self.audio) + len(bytes_data) > RATE * 2 * 46:
                await self.close(code=1009)
                return
            self.audio.extend(bytes_data)
            frame = bytes_data
        else:
            await self.close(code=1003)
            return
        if self.frames.full():
            await self.close(code=1013)
            return
        self.frames.put_nowait(frame)

    async def run_stream(self):
        try:
            transcript = await recognize(self.frames)
            if not transcript or self.finished_at is None:
                await self.close(code=1011)
                return
            latency = round((monotonic() - self.finished_at) * 1000, 1)
            samples = np.frombuffer(self.audio, dtype="<i2").astype(np.float32) / 32768
            caution = await asyncio.to_thread(needs_caution, samples)
            await self.send(text_data=json.dumps({
                "model": "yandex-speechkit-v3", "transcript": transcript,
                "stt_latency_ms": latency, "speech_overlap": caution}))
            await self.close()
        except grpc.RpcError as exc:
            logging.getLogger(__name__).warning("SpeechKit streaming failed: %s", exc.code().name)
            await self.close(code=1011)
        except Exception:
            logging.getLogger(__name__).exception("SpeechKit streaming failed")
            await self.close(code=1011)

    async def disconnect(self, code):
        if self.task is not None:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
