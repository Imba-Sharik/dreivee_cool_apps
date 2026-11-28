from pathlib import Path

from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.decorators import api_view, parser_classes, renderer_classes, throttle_classes
from rest_framework.exceptions import APIException, UnsupportedMediaType, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

from .llm_service import AssistantUnavailable, generate_answer
from .transcription import TranscriptionError, TranscriptionUnavailable, transcribe


MAX_AUDIO_BYTES = 10 * 1024 * 1024
AUDIO_EXTENSIONS = {".flac", ".m4a", ".mp3", ".mp4", ".mpeg", ".mpga", ".ogg", ".wav", ".webm"}


class VoiceTranscriptionThrottle(AnonRateThrottle):
    scope = "voice_transcription"
    rate = "10/min"


class VoiceUpload(serializers.Serializer):
    audio = serializers.FileField()


class VoiceTranscript(serializers.Serializer):
    model = serializers.CharField()
    transcript = serializers.CharField()
    stt_latency_ms = serializers.FloatField()


class VoiceError(serializers.Serializer):
    detail = serializers.CharField()


class VoiceAssistantResponse(VoiceTranscript):
    answer = serializers.CharField()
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


def transcribe_upload(request):
    upload = VoiceUpload(data=request.data)
    if not upload.is_valid():
        raise ValidationError({"detail": str(upload.errors["audio"][0])})

    audio = upload.validated_data["audio"]
    if audio.size > MAX_AUDIO_BYTES:
        raise AudioTooLarge()
    if Path(audio.name).suffix.lower() not in AUDIO_EXTENSIONS:
        raise UnsupportedMediaType(audio.content_type, detail="Unsupported audio format.")
    try:
        return transcribe(audio, audio.name)
    except TranscriptionUnavailable:
        raise VoiceUnavailable() from None
    except TranscriptionError:
        raise VoiceUpstreamError() from None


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
def transcribe_voice(request):
    return Response(transcribe_upload(request))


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
    result = transcribe_upload(request)
    try:
        answer = generate_answer(result["transcript"])
    except AssistantUnavailable:
        return Response({
            **result, "answer": "Сейчас не могу ответить. Попробуй ещё раз.", "status": "partial",
        })
    return Response({**result, "answer": answer, "status": "ok"})
