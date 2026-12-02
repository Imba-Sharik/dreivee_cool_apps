from unittest.mock import patch
from tempfile import TemporaryDirectory
from pathlib import Path
from io import StringIO
from uuid import uuid4

import httpx
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, SimpleTestCase, TestCase

from .models import AIRequestBudget, DemoRide
from .test_replay import write_replay_files


class VoiceWarmupTests(SimpleTestCase):
    @patch.dict("os.environ", {"DRIVEE_VOICE_WARMUP": "0"})
    @patch("voice.views._last_warmup", float("-inf"))
    @patch("voice.views.warm_transcription")
    def test_microphone_open_does_not_warm_by_default(self, stt):
        self.assertEqual(self.client.post("/api/voice/warmup/").status_code, 204)
        stt.assert_not_called()

    @patch.dict("os.environ", {"GROQ_API_KEY": "test", "DRIVEE_VOICE_WARMUP": "1"})
    @patch("voice.views._last_warmup", float("-inf"))
    @patch("voice.transcription.last_activity", float("-inf"))
    @patch("voice.transcription.client.get")
    @patch("voice.views.warm_synthesis")
    def test_warmup_failure_is_nonblocking_and_has_cooldown(self, fish, get):
        get.side_effect = httpx.ConnectTimeout("unavailable")
        for _ in range(2):
            self.assertEqual(self.client.post("/api/voice/warmup/").status_code, 204)
        get.assert_called_once()
        fish.assert_called_once()

    @patch("voice.views.transcribe_async")
    def test_invalid_wav_is_refused_before_stt(self, transcribe):
        response = self.client.post("/api/voice/transcribe/", {
            "audio": SimpleUploadedFile("bad.wav", b"invalid WAV", content_type="audio/wav"),
        })
        self.assertEqual(response.status_code, 400)
        transcribe.assert_not_called()


class ControlledVoiceReadinessTests(TestCase):
    readiness = "/api/voice/readiness/"
    upload = "/api/voice/transcribe/"

    @patch("voice.transcription.client.post")
    def test_readiness_without_key_does_not_dispatch(self, post):
        with patch.dict("os.environ", {"GROQ_API_KEY": "", "DRIVEE_QA_MANUAL_VOICE": "0"}):
            self.assertEqual(self.client.get(self.readiness).json(), {"ready": False, "manual": False})
        post.assert_not_called()

    @patch("voice.views.transcribe_async")
    @patch("voice.views.VoiceTranscriptionThrottle.rate", "60/min")
    def test_run_has_one_owned_replay_and_five_uploads(self, transcribe):
        from .transcription import TranscriptionError

        self.client = Client(REMOTE_ADDR="192.0.2.24")
        run = uuid4()
        budget = AIRequestBudget.objects.create(pk=run, maximum=15, limits={"stt": 5})
        transcribe.side_effect = TranscriptionError("fixture failure")
        flags = {"GROQ_API_KEY": "test", "DRIVEE_AI_BUDGET_RUN": str(run), "DRIVEE_QA_MANUAL_VOICE": "1"}
        with patch.dict("os.environ", flags), TemporaryDirectory() as folder:
            write_replay_files(folder)

            def open_replay(client):
                data = {file.stem: SimpleUploadedFile(file.name, file.read_bytes())
                        for file in Path(folder).glob("*.csv")}
                return client.post("/api/demo/replay/final/", data)

            self.assertFalse(self.client.get(self.readiness).json()["ready"])
            with self.assertRaises(CommandError):
                call_command("ai_budget", "arm", str(run), stdout=StringIO())
            self.assertEqual(open_replay(self.client).status_code, 201)
            self.assertEqual(open_replay(Client()).status_code, 409)
            self.assertFalse(self.client.get(self.readiness).json()["ready"])
            with self.assertRaises(CommandError):
                call_command("ai_budget", "arm", str(uuid4()), stdout=StringIO())
            self.assertFalse(Client().get(self.readiness).json()["ready"])
            missing = self.client.post(self.upload, {"audio": SimpleUploadedFile("voice.webm", b"fixture")})
            self.assertEqual(missing.status_code, 400)
            first_id = str(uuid4())
            def upload(recording_id):
                return self.client.post(self.upload, {"audio": SimpleUploadedFile("voice.webm", b"fixture")},
                                        HTTP_X_VOICE_RECORDING=recording_id, HTTP_X_VOICE_SOURCE="manual")
            self.assertEqual(upload(first_id).status_code, 409)
            transcribe.assert_not_awaited()
            for attempt in range(5):
                recording = first_id if attempt == 0 else str(uuid4())
                call_command("ai_budget", "arm", str(run), stdout=StringIO())
                self.assertTrue(self.client.get(self.readiness).json()["ready"])
                self.assertFalse(Client().get(self.readiness).json()["ready"])
                with self.assertRaises(CommandError):
                    call_command("ai_budget", "arm", str(run), stdout=StringIO())
                response = upload(recording)
                self.assertEqual(response.status_code, 502)
                self.assertNotIn("transcript", response.json())
                self.assertEqual(upload(recording).status_code, 409)
                self.assertEqual(upload(str(uuid4())).status_code, 409 if attempt < 4 else 429)
                self.assertFalse(self.client.get(self.readiness).json()["ready"])
            with self.assertRaises(CommandError):
                call_command("ai_budget", "arm", str(run), stdout=StringIO())
            self.assertFalse(self.client.get(self.readiness).json()["ready"])
        self.assertEqual(transcribe.await_count, 5)
        self.assertEqual(DemoRide.objects.count(), 1)
        budget.refresh_from_db()
        self.assertEqual(budget.used, 0)
