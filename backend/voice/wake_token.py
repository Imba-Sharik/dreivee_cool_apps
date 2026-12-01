import base64
import hmac
import json
import os
import time
from uuid import uuid4

from django.http import JsonResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_POST
from redis import Redis, RedisError

from django.conf import settings


LOCAL_ORIGIN = "http://localhost"
WS_URL = "ws://127.0.0.1:8000/ws/wake/v1"
TTL = 60


def encode_part(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


def issue(secret):
    now = int(time.time())
    claims = {
        "iss": "drive-assist", "aud": "drivee-wake-word", "sub": "local-demo",
        "iat": now, "exp": now + TTL, "jti": str(uuid4()),
    }
    data = b".".join((
        encode_part(b'{"alg":"HS256","typ":"JWT"}'),
        encode_part(json.dumps(claims, separators=(",", ":")).encode()),
    ))
    return (data + b"." + encode_part(hmac.digest(secret.encode(), data, "sha256"))).decode()


@csrf_exempt  # This loopback-only demo uses exact Origin and Fetch Metadata, without cookies.
@never_cache
@require_POST
def wake_token(request):
    secret = os.environ.get("WAKE_JWT_SECRET", "")
    if (
        os.environ.get("WAKE_LOCAL_DEMO") != "1"
        or os.environ.get("DJANGO_PRODUCTION") == "1"
        or len(secret.encode()) < 32
    ):
        return JsonResponse({"error": "wake_unavailable"}, status=404)
    if (
        request.get_host() != "localhost"
        or request.headers.get("Origin") != LOCAL_ORIGIN
        or request.headers.get("Sec-Fetch-Site") != "same-origin"
    ):
        return JsonResponse({"error": "origin_denied"}, status=403)
    try:
        with Redis.from_url(settings.REDIS_URL, socket_connect_timeout=1, socket_timeout=1) as cache:
            if not cache.set("drivee:wake:local-token-rate", "1", nx=True, ex=1):
                return JsonResponse({"error": "rate_limited"}, status=429)
    except RedisError:
        return JsonResponse({"error": "wake_unavailable"}, status=503)
    return JsonResponse({"ws_url": WS_URL, "token": issue(secret), "expires_in": TTL})
