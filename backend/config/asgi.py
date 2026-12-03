from asgiref.sync import sync_to_async
from channels.generic.websocket import AsyncJsonWebsocketConsumer
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import OriginValidator
from django.conf import settings
from django.core.asgi import get_asgi_application
from django.urls import path

from voice.history import close_feed


class HealthSocket(AsyncJsonWebsocketConsumer):
    async def connect(self):
        await self.accept()
        await self.send_json({"status": "ok"})
        await self.close()


django_application = get_asgi_application()
from voice.speechkit_stream import SpeechKitSocket

speech_socket = SpeechKitSocket.as_asgi()
if not settings.WEBSOCKET_ALLOWED_ORIGINS:
    speech_socket = OriginValidator(speech_socket, settings.ALLOWED_HOSTS)
websocket_application = URLRouter([
    path("ws/health/", HealthSocket.as_asgi()),
    path("ws/voice/transcribe/", speech_socket),
])
if settings.WEBSOCKET_ALLOWED_ORIGINS:
    websocket_application = OriginValidator(
        websocket_application, settings.WEBSOCKET_ALLOWED_ORIGINS
    )

router = ProtocolTypeRouter({
    "http": django_application,
    "websocket": websocket_application,
})


async def application(scope, receive, send):
    """Accept Uvicorn's lifespan so the feed reader closes on container stop."""
    if scope["type"] != "lifespan":
        await router(scope, receive, send)
        return
    while True:
        message = await receive()
        if message["type"] == "lifespan.startup":
            await send({"type": "lifespan.startup.complete"})
        elif message["type"] == "lifespan.shutdown":
            await sync_to_async(close_feed, thread_sensitive=False)()
            await send({"type": "lifespan.shutdown.complete"})
            return
