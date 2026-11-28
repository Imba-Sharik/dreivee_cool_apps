from channels.generic.websocket import AsyncJsonWebsocketConsumer
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import OriginValidator
from django.conf import settings
from django.core.asgi import get_asgi_application
from django.urls import path


class HealthSocket(AsyncJsonWebsocketConsumer):
    async def connect(self):
        await self.accept()
        await self.send_json({"status": "ok"})
        await self.close()


django_application = get_asgi_application()
websocket_application = URLRouter([path("ws/health/", HealthSocket.as_asgi())])
if settings.WEBSOCKET_ALLOWED_ORIGINS:
    websocket_application = OriginValidator(
        websocket_application, settings.WEBSOCKET_ALLOWED_ORIGINS
    )

application = ProtocolTypeRouter({
    "http": django_application,
    "websocket": websocket_application,
})
