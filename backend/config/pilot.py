import re
import time
from functools import lru_cache

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.http import JsonResponse
from django.utils.crypto import constant_time_compare
from django.utils.deprecation import MiddlewareMixin
from redis import Redis, RedisError


_ADMIT = """
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
"""


@lru_cache(maxsize=1)
def limiter(url):
    return Redis.from_url(url, socket_timeout=1, socket_connect_timeout=1)


def rejection(status, detail, **kwargs):
    response = JsonResponse({"detail": detail}, status=status, **kwargs)
    response["Cache-Control"] = "no-store"
    return response


class PilotVoiceGate(MiddlewareMixin):
    def __init__(self, get_response):
        super().__init__(get_response)
        mode = settings.DRIVEE_PILOT_VOICE
        if mode not in {"off", "restricted"}:
            raise ImproperlyConfigured("DRIVEE_PILOT_VOICE must be off or restricted.")
        self.restricted = mode == "restricted"
        if self.restricted:
            self.token = settings.DRIVEE_PILOT_TOKEN
            if not re.fullmatch(r"[a-f0-9]{64}", self.token):
                raise ImproperlyConfigured("Restricted pilot voice requires a 32-byte hexadecimal token.")
            try:
                self.limit = int(settings.DRIVEE_PILOT_REQUESTS_PER_MINUTE)
            except ValueError:
                raise ImproperlyConfigured("Pilot voice request limit must be a positive integer.") from None
            if self.limit < 1:
                raise ImproperlyConfigured("Pilot voice request limit must be a positive integer.")

    def process_request(self, request):
        path = request.path_info.rstrip("/")
        if request.method == "OPTIONS" or not path.startswith("/api/voice/") or path == "/api/voice/timing":
            return None

        supplied = request.headers.get("X-Drivee-Pilot-Token")
        if not self.restricted:
            # Keep existing callers working. Requests tagged by Edge may use
            # providers only after the origin has enabled the pilot safeguards.
            if supplied is not None:
                return rejection(503, "Pilot voice is disabled.")
            return None
        if not constant_time_compare(self.token, supplied or ""):
            return rejection(403, "Restricted voice access.")

        now = int(time.time())
        try:
            count = limiter(settings.REDIS_URL).eval(_ADMIT, 1, f"drivee:pilot:voice:{now // 60}", 120)
        except RedisError:
            return rejection(503, "Pilot voice quota is unavailable.")
        if count > self.limit:
            return rejection(429, "Pilot voice request quota exceeded.", headers={"Retry-After": str(60 - now % 60)})
        return None
