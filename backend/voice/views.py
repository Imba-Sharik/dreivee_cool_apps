import json
import logging
import os
from functools import wraps
from pathlib import Path
from threading import Lock
from time import monotonic
import wave
from uuid import UUID

from asgiref.sync import sync_to_async
from django.http import StreamingHttpResponse
from django.db import transaction
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.decorators import api_view, parser_classes, renderer_classes, throttle_classes
from rest_framework.exceptions import APIException, NotFound, UnsupportedMediaType, ValidationError
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from . import ai_budget
from .demo_api import DemoContext, DemoLogDetails, DemoSnapshot, HistoryMessage, authorized_demo, demo_events, run_demo
from .demo_intent import can_confirm_early
from .llm_service import AssistantUnavailable, generate_answer, generate_answer_async
from .models import DemoRide
from .session_access import browser_owner
from .overlap import upload_needs_caution
from .synthesis import SpeechSynthesisError, SpeechSynthesisUnavailable, synthesize, warm_synthesis
from .transcription import TranscriptionError, TranscriptionUnavailable, transcribe, transcribe_async, transcription_configured, warm_transcription


MAX_AUDIO_BYTES = 10 * 1024 * 1024
MAX_WAV_SECONDS = 60
AUDIO_EXTENSIONS = {".flac", ".m4a", ".mp3", ".mp4", ".mpeg", ".mpga", ".ogg", ".wav", ".webm"}


class VoiceTranscriptionThrottle(AnonRateThrottle):
    scope = "voice_transcription"
    rate = "10/min"


_warmup_lock = Lock()
_last_warmup = float("-inf")


@extend_schema(exclude=True)
@api_view(["POST"])
def warm_voice(request):
    global _last_warmup
    if os.getenv("DRIVEE_VOICE_WARMUP", "0") != "1":
        return Response(status=status.HTTP_204_NO_CONTENT, headers={"Cache-Control": "no-store"})
    with _warmup_lock:
        should_warm = monotonic() - _last_warmup >= 60
        if should_warm:
            _last_warmup = monotonic()
    if should_warm:
        warm_transcription()
        warm_synthesis()
    return Response(status=status.HTTP_204_NO_CONTENT, headers={"Cache-Control": "no-store"})


class VoiceAnswerThrottle(VoiceTranscriptionThrottle):
    scope = "voice_answer"

    def allow_request(self, request, view):
        if isinstance(request.data, dict) and "demo" in request.data:
            self.scope = "demo_answer"
            self.num_requests, self.duration = self.parse_rate("60/min")
        return super().allow_request(request, view)


class VoiceUpload(serializers.Serializer):
    audio = serializers.FileField()


class VoiceTiming(serializers.Serializer):
    request_id = serializers.UUIDField()
    speech_end_at = serializers.DateTimeField()
    end_source = serializers.ChoiceField(choices=["vad", "manual"])
    outcome = serializers.ChoiceField(choices=["playing", "stt_error", "answer_error", "audio_error", "audio_blocked", "cancelled"])
    stt_http_status = serializers.IntegerField(min_value=100, max_value=599, required=False)
    capture_ms = serializers.IntegerField(min_value=0)
    speech_to_stop_ms = serializers.IntegerField(min_value=0, required=False)
    audio_prepare_ms = serializers.IntegerField(min_value=0, required=False)
    audio_bytes = serializers.IntegerField(min_value=0, required=False)
    upload_kind = serializers.ChoiceField(choices=["early", "final"], required=False)
    stt_ms = serializers.IntegerField(min_value=0, required=False)
    provider_stt_ms = serializers.IntegerField(min_value=0, required=False)
    answer_ms = serializers.IntegerField(min_value=0, required=False)
    audio_start_ms = serializers.IntegerField(min_value=0, required=False)
    cue_start_ms = serializers.IntegerField(min_value=0, required=False)
    audio_source = serializers.ChoiceField(choices=["clip", "tts"], required=False)
    elapsed_ms = serializers.IntegerField(min_value=0)


class TimingThrottle(AnonRateThrottle):
    scope = "voice_timing"
    rate = "120/min"


@extend_schema(exclude=True)
@api_view(["POST"])
@parser_classes([JSONParser])
@throttle_classes([TimingThrottle])
def voice_timing(request):
    record = VoiceTiming(data=request.data)
    record.is_valid(raise_exception=True)
    logging.getLogger("voice.timing").info("voice_timing %s", json.dumps(record.data))
    return Response(status=status.HTTP_204_NO_CONTENT)


class VoiceTranscript(serializers.Serializer):
    model = serializers.CharField()
    transcript = serializers.CharField()
    stt_latency_ms = serializers.FloatField()
    fast_end = serializers.BooleanField(required=False)
    speech_overlap = serializers.BooleanField(required=False)


class VoiceError(serializers.Serializer):
    detail = serializers.CharField()


class VoiceAssistantResponse(VoiceTranscript):
    answer = serializers.CharField()
    tts_text = serializers.CharField(required=False)
    status = serializers.ChoiceField(choices=["ok", "partial"])


class VoiceAnswerRequest(serializers.Serializer):
    transcript = serializers.CharField(max_length=2000)
    demo = DemoContext(required=False)
    history = HistoryMessage(many=True, required=False, max_length=100)


class VoiceAnswerResponse(serializers.Serializer):
    state = DemoSnapshot(required=False)
    answer = serializers.CharField()
    tts_text = serializers.CharField(required=False)
    audio_url = serializers.CharField(required=False)
    end_conversation = serializers.BooleanField(required=False)
    smart_enabled = serializers.BooleanField(required=False)
    log_details = DemoLogDetails(required=False)
    status = serializers.ChoiceField(choices=["ok", "partial"])


class AudioTooLarge(APIException):
    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    default_detail = "Audio exceeds 10 MiB."


class VoiceUnavailable(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "Transcription is unavailable."


class VoiceUpstreamError(APIException):
    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "The audio could not be transcribed."


def validate_audio_upload(request):
    upload = VoiceUpload(data=request.data)
    if not upload.is_valid():
        raise ValidationError({"detail": str(upload.errors["audio"][0])})

    audio = upload.validated_data["audio"]
    if audio.size > MAX_AUDIO_BYTES:
        raise AudioTooLarge()
    extension = Path(audio.name).suffix.lower()
    if extension not in AUDIO_EXTENSIONS:
        raise UnsupportedMediaType(audio.content_type, detail="Unsupported audio format.")
    if extension == ".wav":
        try:
            with wave.open(audio, "rb") as wav:
                frames = wav.getnframes()
                frame_bytes = wav.getnchannels() * wav.getsampwidth()
                if not frames or frames * frame_bytes > audio.size:
                    raise ValidationError({"detail": "WAV contains no complete audio."})
                if frames > wav.getframerate() * MAX_WAV_SECONDS:
                    raise AudioTooLarge("WAV exceeds the recording duration limit.")
        except (wave.Error, EOFError):
            raise ValidationError({"detail": "Invalid WAV recording."}) from None
        finally:
            audio.seek(0)
    return audio


def transcribe_upload(request):
    audio = validate_audio_upload(request)
    try:
        return transcribe(audio, audio.name)
    except TranscriptionUnavailable:
        raise VoiceUnavailable() from None
    except TranscriptionError:
        raise VoiceUpstreamError() from None


@extend_schema(exclude=True)
@api_view(["GET"])
def voice_readiness(request):
    manual = os.getenv("DRIVEE_QA_MANUAL_VOICE") == "1"
    ready = transcription_configured() and ai_budget.remaining("stt") != 0
    if manual and ready:
        try:
            owner = browser_owner(request)
        except NotFound:
            owner = None
        run = ai_budget.run_id()
        ride = DemoRide.objects.filter(pk=run, owner=owner).first() if run and owner else None
        ready = (ride is not None and ride.state.get("qa_manual_stt_armed") is True
                 and ride.state.get("qa_manual_stt_attempts", 0) < 5)
    return Response({"ready": ready, "manual": manual}, headers={"Cache-Control": "no-store"})


@extend_schema(
    operation_id="transcribeVoice",
    description="Transcribe one Russian audio recording, up to 10 MiB.",
    request={"multipart/form-data": VoiceUpload},
    responses={
        200: VoiceTranscript, 400: VoiceError, 413: VoiceError, 415: VoiceError,
        429: VoiceError, 502: VoiceError, 503: VoiceError,
    },
)
@api_view(["POST"])
@parser_classes([MultiPartParser])
@renderer_classes([JSONRenderer])
@throttle_classes([VoiceTranscriptionThrottle])
def prepare_transcription(request):
    prepared = prepare_audio_upload(request)
    if os.getenv("DRIVEE_QA_MANUAL_VOICE") == "1":
        run = ai_budget.run_id()
        owner = browser_owner(request)
        if not run or ai_budget.remaining("stt") == 0:
            raise VoiceUnavailable()
        try:
            recording = str(UUID(request.headers.get("X-Voice-Recording", "")))
        except ValueError:
            return Response({"detail": "Manual recording ID required."}, status=400)
        if request.headers.get("X-Voice-Source") != "manual":
            return Response({"detail": "Manual recording source required."}, status=400)
        with transaction.atomic():
            ride = DemoRide.objects.select_for_update().filter(pk=run, owner=owner).first()
            if ride is None:
                raise VoiceUnavailable()
            attempts = ride.state.get("qa_manual_stt_attempts", 0)
            recordings = ride.state.get("qa_manual_recordings", [])
            if recording in recordings:
                return Response({"detail": "Recording already submitted."}, status=409)
            if attempts >= 5:
                return Response({"detail": "Manual STT limit reached."}, status=429)
            if ride.state.get("qa_manual_stt_armed") is not True:
                return Response({"detail": "Manual STT upload has not been armed by the operator."}, status=409)
            del ride.state["qa_manual_stt_armed"]
            ride.state["qa_manual_stt_attempts"] = attempts + 1
            ride.state["qa_manual_recordings"] = [*recordings, recording]
            ride.save(update_fields=["state"])
    return prepared


def prepare_audio_upload(request):
    response = Response()
    response.voice_upload = validate_audio_upload(request)
    return response


async def transcribe_prepared_upload(prepared):
    audio = getattr(prepared, "voice_upload", None)
    if audio is None:
        return prepared
    try:
        caution = await sync_to_async(upload_needs_caution, thread_sensitive=False)(audio)
        result = await transcribe_async(audio, audio.name)
        if caution:
            result["speech_overlap"] = True
        elif can_confirm_early(result["transcript"]):
            result["fast_end"] = True
        return result
    except TranscriptionUnavailable:
        error = VoiceUnavailable()
    except TranscriptionError:
        error = VoiceUpstreamError()
    prepared.data = {"detail": error.detail}
    prepared.status_code = error.status_code
    return prepared


@wraps(prepare_transcription)
async def transcribe_voice(request):
    prepared = await sync_to_async(prepare_transcription)(request)
    result = await transcribe_prepared_upload(prepared)
    if isinstance(result, dict):
        prepared.data = result
    recording = request.headers.get("X-Voice-Recording")
    source = request.headers.get("X-Voice-Source")
    if recording and source in ("manual", "vad", "early"):
        try:
            recording = UUID(recording)
        except ValueError:
            pass
        else:
            logging.getLogger("voice.timing").info("voice_stt recording_id=%s source=%s status=%s",
                                                  recording, source, prepared.status_code)
    return prepared


@extend_schema(
    operation_id="askVoiceAssistant",
    description="Transcribe audio with Groq and generate a text answer with OpenAI.",
    request={"multipart/form-data": VoiceUpload},
    responses={
        200: VoiceAssistantResponse, 400: VoiceError, 413: VoiceError, 415: VoiceError,
        429: VoiceError, 502: VoiceError, 503: VoiceError,
    },
)
@api_view(["POST"])
@parser_classes([MultiPartParser])
@renderer_classes([JSONRenderer])
@throttle_classes([VoiceTranscriptionThrottle])
def voice_assistant(request):
    if os.getenv("DRIVEE_QA_MANUAL_VOICE") == "1":
        raise VoiceUnavailable()
    result = transcribe_upload(request)
    return Response({**result, **assistant_answer(result["transcript"])})


def assistant_answer(transcript):
    try:
        reply = generate_answer(transcript)
    except AssistantUnavailable:
        reply = None
    return assistant_result(reply)


def assistant_result(reply):
    if reply is None:
        return {"answer": "Сейчас не могу ответить. Попробуй ещё раз.", "status": "partial"}
    return {"answer": reply["text"], "tts_text": reply["tts_text"], "status": "ok"}


@extend_schema(
    operation_id="answerVoiceTranscript",
    description="With demo context, include text/event-stream alongside application/json in Accept to receive an optional speech event followed by the committed answer.",
    request=VoiceAnswerRequest,
    responses={(200, "application/json"): VoiceAnswerResponse, (200, "text/event-stream"): OpenApiTypes.STR,
               400: VoiceError, 415: VoiceError, 429: VoiceError},
)
@api_view(["POST"])
@parser_classes([JSONParser])
@renderer_classes([JSONRenderer])
@throttle_classes([VoiceAnswerThrottle])
def answer_voice_transcript(request):
    if not isinstance(request.data, dict) or not isinstance(request.data.get("transcript"), str):
        raise ValidationError({"detail": "Send a JSON object with a transcript field."})
    serializer = VoiceAnswerRequest(data=request.data)
    if not serializer.is_valid():
        if "transcript" in serializer.errors:
            raise ValidationError({"detail": str(serializer.errors["transcript"][0])})
        raise ValidationError(serializer.errors)
    if "demo" in serializer.validated_data:
        data = serializer.validated_data
        ride = authorized_demo(request, data["demo"], create=True)
        if "text/event-stream" in request.headers.get("Accept", ""):
            events = demo_events(data["demo"], transcript=data["transcript"], history=data.get("history", []), ride=ride)
            return StreamingHttpResponse(
                stream_demo_events(events), content_type="text/event-stream",
                headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"},
            )
        return Response(run_demo(data["demo"], transcript=data["transcript"], history=data.get("history", []), ride=ride))
    return Response(assistant_answer(serializer.validated_data["transcript"]))


class VoiceSynthesisThrottle(VoiceTranscriptionThrottle):
    scope = "voice_synthesis"


class VoiceSynthesisRequest(serializers.Serializer):
    text = serializers.CharField(max_length=1000)


@extend_schema(
    operation_id="synthesizeVoice",
    description="Generate an MP3 from the assistant's answer using Fish Audio.",
    request=VoiceSynthesisRequest,
    responses={
        (200, "audio/mpeg"): OpenApiTypes.BINARY,
        400: VoiceError, 415: VoiceError, 429: VoiceError, 502: VoiceError, 503: VoiceError,
    },
)
@api_view(["POST"])
@parser_classes([JSONParser])
@renderer_classes([JSONRenderer])
@throttle_classes([VoiceSynthesisThrottle])
def synthesize_voice(request):
    if not isinstance(request.data, dict) or not isinstance(request.data.get("text"), str):
        raise ValidationError({"detail": "Send a JSON object with a text field."})
    serializer = VoiceSynthesisRequest(data=request.data)
    if not serializer.is_valid():
        raise ValidationError({"detail": str(serializer.errors["text"][0])})
    try:
        audio = synthesize(serializer.validated_data["text"])
    except SpeechSynthesisUnavailable:
        return Response({"detail": "Speech synthesis is unavailable."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    except SpeechSynthesisError:
        return Response({"detail": "Speech synthesis failed."}, status=status.HTTP_502_BAD_GATEWAY)
    return StreamingHttpResponse(audio, content_type="audio/mpeg",
                                 headers={"Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no"})


def sse_event(name, payload):
    return f"event: {name}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


async def stream_demo_events(events):
    advance = sync_to_async(next, thread_sensitive=True)
    try:
        while (event := await advance(events, None)) is not None:
            yield sse_event(*event)
    finally:
        await sync_to_async(events.close, thread_sensitive=True)()


async def assistant_events(result):
    yield sse_event("transcript", result)
    try:
        reply = await generate_answer_async(result["transcript"])
    except AssistantUnavailable:
        reply = None
    yield sse_event("answer", assistant_result(reply))


@extend_schema(
    operation_id="streamVoiceAssistant",
    description="Emit transcript and answer as two consecutive SSE events.",
    request={"multipart/form-data": VoiceUpload},
    responses={
        (200, "text/event-stream"): OpenApiTypes.STR,
        400: VoiceError, 413: VoiceError, 415: VoiceError, 429: VoiceError,
        502: VoiceError, 503: VoiceError,
    },
)
@api_view(["POST"])
@parser_classes([MultiPartParser])
@renderer_classes([JSONRenderer])
@throttle_classes([VoiceTranscriptionThrottle])
def prepare_voice_stream(request):
    if os.getenv("DRIVEE_QA_MANUAL_VOICE") == "1":
        raise VoiceUnavailable()
    return prepare_audio_upload(request)


@wraps(prepare_voice_stream)
async def stream_voice_assistant(request):
    prepared = await sync_to_async(prepare_voice_stream)(request)
    result = await transcribe_prepared_upload(prepared)
    if not isinstance(result, dict):
        return result
    return StreamingHttpResponse(
        assistant_events(result),
        content_type="text/event-stream; charset=utf-8",
        headers={"Cache-Control": "no-store", "Allow": prepared["Allow"]},
    )
