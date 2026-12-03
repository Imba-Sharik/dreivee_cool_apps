from unittest.mock import patch
from uuid import uuid4

import httpx
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import OperationalError
from django.test import TransactionTestCase
from openai import APIConnectionError, OpenAI

from .ai_budget import BudgetDenied, KINDS, hooks
from .models import AIRequestBudget


@patch.dict("os.environ", {"DRIVEE_AI_LIVE_EGRESS": "0"})
class AIRequestBudgetTests(TransactionTestCase):
    def test_driver_voice_is_rejected_before_decode_or_transcription_in_controlled_mode(self):
        for env in (
            {"DRIVEE_AI_BUDGET_REQUIRED": "1", "DRIVEE_QA_MANUAL_VOICE": "0"},
            {"DRIVEE_AI_BUDGET_REQUIRED": "0", "DRIVEE_QA_MANUAL_VOICE": "1"},
        ):
            with self.subTest(env=env), patch.dict("os.environ", {**env, "DRIVEE_AI_BUDGET_RUN": ""}), patch(
                "voice.speaker.transcribe"
            ) as transcribe, patch("voice.speaker.wave.open") as decode:
                response = self.client.post("/api/voice/driver/")
                self.assertEqual(response.status_code, 403)
                decode.assert_not_called()
                transcribe.assert_not_called()

    def test_limit_zero_and_15_dispatched_attempts_with_multiple_clients(self):
        sent = []

        def responder(request):
            sent.append(request.method)
            return httpx.Response(503 if len(sent) == 1 else 200, content=b"mock")

        for maximum in (0, 1, 15):
            with self.subTest(maximum=maximum):
                sent.clear()
                run = AIRequestBudget.objects.create(pk=uuid4(), maximum=maximum)
                with patch.dict("os.environ", {"DRIVEE_AI_BUDGET_RUN": str(run.pk)}):
                    for i in range(maximum + 1):
                        kind = KINDS[i % len(KINDS)]
                        with httpx.Client(transport=httpx.MockTransport(responder), event_hooks=hooks(kind)) as client:
                            method = "GET" if kind == "warmup" else "POST"
                            if i < maximum:
                                with client.stream(method, "https://provider.test/") as response:
                                    self.assertEqual(response.read(), b"mock")
                            else:
                                with self.assertRaises(BudgetDenied):
                                    client.request(method, "https://provider.test/")
                run.refresh_from_db()
                self.assertEqual((len(sent), run.used, sum(run.attempts.values())), (maximum, maximum, maximum))

    def test_redirect_is_charged_to_original_component_and_blocked_before_dispatch(self):
        sent = []

        def redirect(request):
            sent.append(request.url.path)
            return httpx.Response(303, headers={"Location": "/redirected"})

        run = AIRequestBudget.objects.create(pk=uuid4(), maximum=3, limits={"stt": 1})
        with patch.dict("os.environ", {"DRIVEE_AI_BUDGET_RUN": str(run.pk)}), httpx.Client(
            transport=httpx.MockTransport(redirect), event_hooks=hooks("stt"), follow_redirects=True,
        ) as client:
            with self.assertRaises(BudgetDenied):
                client.post("https://provider.test/first")
        run.refresh_from_db()
        self.assertEqual(sent, ["/first"])
        self.assertEqual(run.attempts, {"stt": 1})

    def test_sdk_retry_stops_at_transport_budget(self):
        run = AIRequestBudget.objects.create(pk=uuid4(), maximum=1)
        sent = []

        def responder(request):
            sent.append(request.method)
            return httpx.Response(500, headers={"Retry-After": "0.001"}, json={"error": {"message": "mock"}})

        with patch.dict("os.environ", {"DRIVEE_AI_BUDGET_RUN": str(run.pk)}), httpx.Client(
            transport=httpx.MockTransport(responder), event_hooks=hooks("llm"),
        ) as transport, OpenAI(api_key="mock", base_url="https://provider.test/v1", http_client=transport, max_retries=1) as client:
            with self.assertRaises(APIConnectionError) as error:
                client.responses.create(model="mock", input="mock")
            self.assertIsInstance(error.exception.__cause__, BudgetDenied)
        run.refresh_from_db()
        self.assertEqual(sent, ["POST"])
        self.assertEqual(run.attempts, {"llm": 1})

    def test_invalid_missing_closed_and_unavailable_accounting_fail_closed(self):
        run = AIRequestBudget.objects.create(pk=uuid4(), maximum=5)
        with httpx.Client(transport=httpx.MockTransport(lambda request: self.fail("unexpected dispatch")),
                          event_hooks=hooks("stt")) as client:
            for run_id in ("", "bad", str(uuid4())):
                with patch.dict("os.environ", {"DRIVEE_AI_BUDGET_REQUIRED": "1", "DRIVEE_AI_BUDGET_RUN": run_id}):
                    with self.assertRaises(BudgetDenied):
                        client.post("https://provider.test/")
            with patch.dict("os.environ", {"DRIVEE_AI_BUDGET_RUN": str(run.pk)}):
                with patch.object(AIRequestBudget.objects, "select_for_update", side_effect=OperationalError):
                    with self.assertRaises(BudgetDenied):
                        client.post("https://provider.test/")
                call_command("ai_budget", "close", str(run.pk))
                with self.assertRaises(BudgetDenied):
                    client.post("https://provider.test/")
        with self.assertRaises(CommandError):
            call_command("ai_budget", "open", str(run.pk), total=15)

    def test_live_mode_restricts_destination_and_component_before_charging(self):
        run = AIRequestBudget.objects.create(pk=uuid4(), maximum=15, limits={"stt": 5, "warmup": 0})
        sent = []

        def responder(request):
            sent.append(request.url.host)
            return httpx.Response(200)

        with patch.dict("os.environ", {"DRIVEE_AI_LIVE_EGRESS": "1", "DRIVEE_AI_BUDGET_RUN": str(run.pk)}), httpx.Client(
            transport=httpx.MockTransport(responder), event_hooks=hooks("stt"),
        ) as client:
            for url in ("http://api.groq.com/", "https://api.openai.com/", "https://api.groq.com:80/"):
                with self.assertRaises(BudgetDenied):
                    client.post(url)
            with self.assertRaises(BudgetDenied):
                client.get("https://api.groq.com/")
            self.assertEqual(client.post("https://api.groq.com/").status_code, 200)
        run.refresh_from_db()
        self.assertEqual(sent, ["api.groq.com"])
        self.assertEqual(run.attempts, {"stt": 1})
