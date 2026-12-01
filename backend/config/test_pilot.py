from unittest.mock import patch

from django.core.exceptions import ImproperlyConfigured
from django.test import RequestFactory, SimpleTestCase, override_settings
from redis import RedisError

from .pilot import PilotVoiceGate


TOKEN = "a" * 64


@override_settings(
    DRIVEE_PILOT_VOICE="restricted",
    DRIVEE_PILOT_TOKEN=TOKEN,
    DRIVEE_PILOT_REQUESTS_PER_MINUTE="2",
    ALLOWED_HOSTS=["testserver"],
    CORS_ALLOWED_ORIGINS=["https://drive-assist.ru"],
    SECURE_SSL_REDIRECT=False,
)
class PilotVoiceGateTests(SimpleTestCase):
    def test_denies_all_current_provider_urls_before_the_view(self):
        routes = ("warmup", "transcribe", "answer", "synthesize", "assistant", "assistant/stream")
        with patch("config.pilot.limiter") as limiter:
            for route in routes:
                for headers in ({}, {"X-Drivee-Pilot-Token": f"{TOKEN}, {TOKEN}"}, {"X-Drivee-Pilot-Token": "неверно"}):
                    with self.subTest(route=route, headers=headers):
                        response = self.client.post(f"/api/voice/{route}/", headers=headers)
                        self.assertEqual(response.status_code, 403)
            limiter.assert_not_called()

    def test_valid_token_reaches_existing_view_but_quota_is_shared(self):
        headers = {"X-Drivee-Pilot-Token": TOKEN, "Origin": "https://drive-assist.ru"}
        with patch("config.pilot.time.time", return_value=125), patch("config.pilot.limiter") as limiter:
            redis = limiter.return_value
            redis.eval.side_effect = [1, 2, 3]
            for endpoint in ("synthesize", "answer"):
                # Invalid input reaches validation without invoking a provider.
                self.assertEqual(self.client.post(
                    f"/api/voice/{endpoint}/", {}, content_type="application/json", headers=headers,
                ).status_code, 400)
            response = self.client.post("/api/voice/synthesize/", headers=headers)
            self.assertEqual(response.status_code, 429)
            self.assertEqual(response["Retry-After"], "55")
            self.assertEqual(response["Cache-Control"], "no-store")
            self.assertEqual(response["Access-Control-Allow-Origin"], headers["Origin"])
            self.assertEqual([call.args[1:] for call in redis.eval.call_args_list], [(1, "drivee:pilot:voice:2", 120)] * 3)

    def test_redis_failure_rejects_authorized_requests(self):
        with patch("config.pilot.limiter", side_effect=RedisError):
            response = self.client.post("/api/voice/synthesize/", headers={"X-Drivee-Pilot-Token": TOKEN})
        self.assertEqual(response.status_code, 503)

    def test_preserves_preflight_and_local_simulator_routes(self):
        with patch("config.pilot.limiter") as limiter:
            response = self.client.options("/api/voice/answer/", headers={
                "Origin": "https://drive-assist.ru", "Access-Control-Request-Method": "POST",
            })
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response["Access-Control-Allow-Origin"], "https://drive-assist.ru")
            gate = PilotVoiceGate(lambda request: None)
            for path in ("/api/demo/command/", "/api/voice/timing/", "/api/health/"):
                self.assertIsNone(gate.process_request(RequestFactory().post(path)))
            limiter.assert_not_called()

    @override_settings(DRIVEE_PILOT_VOICE="off", DRIVEE_PILOT_TOKEN="")
    def test_disabled_gate_preserves_public_api_and_blocks_tagged_pilot_calls(self):
        self.assertEqual(self.client.post("/api/voice/synthesize/", {}, content_type="application/json").status_code, 400)
        response = self.client.post("/api/voice/synthesize/", headers={"X-Drivee-Pilot-Token": TOKEN})
        self.assertEqual(response.status_code, 503)

    @override_settings(DRIVEE_PILOT_TOKEN="")
    def test_restricted_mode_requires_a_token(self):
        with self.assertRaises(ImproperlyConfigured):
            PilotVoiceGate(lambda request: None)
