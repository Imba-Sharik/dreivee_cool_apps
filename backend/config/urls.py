from django.conf import settings
from django.db import DatabaseError, connection
from django.urls import path
from drf_spectacular.utils import extend_schema, inline_serializer
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView
from redis import Redis, RedisError
from rest_framework import serializers, status
from rest_framework.decorators import api_view, renderer_classes
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response

from voice.views import answer_voice_transcript, stream_voice_assistant, synthesize_voice, transcribe_voice, voice_assistant, voice_readiness, voice_timing, warm_voice
from voice.demo_api import demo_command, open_demo_feed, proactive_recommendation, replay_snapshot, start_replay, upload_final_replay
from voice.wake_token import wake_token
from voice.speaker import driver_voice


@extend_schema(
    operation_id="getHealth",
    description="Check connectivity from Django to PostgreSQL and Redis.",
    responses={
        200: inline_serializer(
            name="HealthOk",
            fields={"status": serializers.ChoiceField(choices=["ok"])},
        ),
        503: inline_serializer(
            name="HealthUnavailable",
            fields={"status": serializers.ChoiceField(choices=["unavailable"])},
        ),
    },
)
@api_view(["GET"])
@renderer_classes([JSONRenderer])
def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        with Redis.from_url(settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2) as cache:
            cache.ping()
    except (DatabaseError, RedisError):
        return Response({"status": "unavailable"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
    return Response({"status": "ok"})


urlpatterns = [
    path("api/demo/command/", demo_command),
    path("api/demo/feed/<uuid:session>/", open_demo_feed),
    path("api/demo/replay/", start_replay),
    path("api/demo/replay/final/", upload_final_replay),
    path("api/demo/recommendation/", proactive_recommendation),
    path("api/demo/replay/<uuid:session>/", replay_snapshot),
    path("api/health/", health),
    path("api/voice/transcribe/", transcribe_voice),
    path("api/voice/readiness/", voice_readiness),
    path("api/voice/driver/", driver_voice),
    path("api/voice/wake-token/", wake_token),
    path("api/voice/warmup/", warm_voice),
    path("api/voice/timing/", voice_timing),
    path("api/voice/answer/", answer_voice_transcript),
    path("api/voice/synthesize/", synthesize_voice),
    path("api/voice/assistant/", voice_assistant),
    path("api/voice/assistant/stream/", stream_voice_assistant),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
]
