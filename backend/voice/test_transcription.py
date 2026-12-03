import io
import wave
from unittest.mock import patch

import httpx
from django.test import SimpleTestCase

from .transcription import RATE, SPEECHKIT_URL, transcribe


class SpeechKitTests(SimpleTestCase):
    @patch.dict("os.environ", {"STT_PROVIDER": "speechkit", "YANDEX_SPEECHKIT_API_KEY": "test"})
    @patch("voice.transcription.client.post")
    def test_sends_decoded_pcm_and_adapts_result(self, post):
        samples = b"\x01\x00" * 100
        recording = io.BytesIO()
        with wave.open(recording, "wb") as audio:
            audio.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
            audio.writeframes(samples)
        recording.seek(0)
        post.return_value = httpx.Response(200, json={"result": "Бери заказ"})

        result = transcribe(recording, "test.wav")

        self.assertEqual(result["model"], "yandex-speechkit")
        self.assertEqual(result["transcript"], "Бери заказ")
        post.assert_called_once()
        self.assertEqual(post.call_args.args, (SPEECHKIT_URL,))
        self.assertEqual(post.call_args.kwargs["content"], samples)
        self.assertEqual(post.call_args.kwargs["headers"]["Authorization"], "Api-Key test")
        self.assertEqual(post.call_args.kwargs["params"]["sampleRateHertz"], RATE)


class VoiceWarmupTests(SimpleTestCase):
    @patch.dict("os.environ", {"GROQ_API_KEY": "test", "STT_PROVIDER": "groq"})
    @patch("voice.views._last_warmup", float("-inf"))
    @patch("voice.transcription.last_activity", float("-inf"))
    @patch("voice.transcription.client.get")
    @patch("voice.views.warm_openai")
    @patch("voice.views.warm_synthesis")
    def test_warmup_failure_is_nonblocking_and_has_cooldown(self, fish, openai, get):
        get.side_effect = httpx.ConnectTimeout("unavailable")
        for _ in range(2):
            self.assertEqual(self.client.post("/api/voice/warmup/").status_code, 204)
        get.assert_called_once()
        openai.assert_called_once()
        fish.assert_called_once()
