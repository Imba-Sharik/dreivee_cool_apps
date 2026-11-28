from django.conf import settings
from django.db import DatabaseError, connection
from django.http import JsonResponse
from django.urls import path
from redis import Redis, RedisError


def health(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        with Redis.from_url(settings.REDIS_URL, socket_connect_timeout=2, socket_timeout=2) as cache:
            cache.ping()
    except (DatabaseError, RedisError):
        return JsonResponse({"status": "unavailable"}, status=503)
    return JsonResponse({"status": "ok"})


urlpatterns = [path("api/health/", health)]
