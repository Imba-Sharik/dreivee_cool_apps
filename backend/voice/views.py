from pathlib import Path

from drf_spectacular.utils import extend_schema
from rest_framework import serializers, status
from rest_framework.decorators import api_view, parser_classes, renderer_classes, throttle_classes
from rest_framework.parsers import MultiPartParser
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle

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
    upload = VoiceUpload(data=request.data)
    if not upload.is_valid():
        return Response({"detail": str(upload.errors["audio"][0])}, status=status.HTTP_400_BAD_REQUEST)

    audio = upload.validated_data["audio"]
    if audio.size > MAX_AUDIO_BYTES:
        return Response({"detail": "Audio exceeds 10 MiB."}, status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE)
    if Path(audio.name).suffix.lower() not in AUDIO_EXTENSIONS:
        return Response({"detail": "Unsupported audio format."}, status=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE)
    try:
        return Response(transcribe(audio, audio.name))
    except TranscriptionUnavailable:
        return Response({"detail": "Transcription is unavailable."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    except TranscriptionError:
        return Response({"detail": "The audio could not be transcribed."}, status=status.HTTP_502_BAD_GATEWAY)
