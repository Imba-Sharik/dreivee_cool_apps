import io
import os
from pathlib import Path
from unittest import skipUnless
from unittest.mock import patch

import numpy as np
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase

from . import speaker
from .overlap import upload_needs_caution


class DriverVoiceTests(SimpleTestCase):
    @patch("voice.overlap.needs_caution", return_value=False)
    def test_browser_upload_is_checked_and_rewound_for_transcription(self, check):
        wav = speaker.as_wav([np.ones(speaker.RATE)])
        self.assertFalse(upload_needs_caution(wav))
        check.assert_called_once()
        self.assertEqual(wav.read(4), b"RIFF")
        damaged = io.BytesIO(b"broken audio")
        self.assertTrue(upload_needs_caution(damaged))
        self.assertEqual(damaged.tell(), 0)

    def post(self, profile=None):
        audio = speaker.as_wav([np.ones(4 * speaker.RATE) * 0.1])
        fields = {"audio": SimpleUploadedFile("sample.wav", audio.read(), "audio/wav")}
        if profile:
            fields["profile"] = profile
        return self.client.post("/api/voice/driver/", fields)

    @patch("voice.speaker.transcribe")
    @patch("voice.speaker.extractor")
    @patch("voice.speaker.embedding")
    @patch("voice.speaker.utterances")
    def test_only_verified_speech_reaches_transcription(self, utterances, embedding, extractor, stt):
        extractor.return_value.dim = 2
        utterances.return_value = [np.ones(4 * speaker.RATE)]
        driver = np.array([1., 0.])
        other = np.array([0., 1.])
        embedding.return_value = driver
        enrolled = self.post().json()
        self.assertEqual(enrolled["decision"], "enrolled")
        profile = enrolled["profile"]
        self.assertEqual(self.post(profile + "x").json()["decision"], "invalid_profile")
        embedding.side_effect = [driver, other]
        self.assertEqual(self.post(profile).json()["decision"], "uncertain")
        utterances.return_value = [np.ones(speaker.RATE // 3)]
        self.assertEqual(self.post(profile).json()["decision"], "short")
        stt.assert_not_called()
        utterances.return_value = [np.ones(speaker.RATE)]
        embedding.side_effect = None
        stt.return_value = {"transcript": "Ставь пятьсот", "stt_latency_ms": 90}
        self.assertEqual(self.post(profile).json(), {"decision": "matched", **stt.return_value})
        stt.assert_called_once()
        self.assertIsInstance(stt.call_args.args[0], io.BytesIO)

    @skipUnless(os.getenv("SPEAKER_TEST_WAV_DIR"), "needs official sherpa-onnx test recordings")
    @patch("voice.speaker.transcribe")
    def test_real_speakers_on_distinct_recordings(self, stt):
        folder = Path(os.environ["SPEAKER_TEST_WAV_DIR"])
        def submit(name, profile=None):
            audio = SimpleUploadedFile("sample.wav", (folder / f"{name}.wav").read_bytes(), "audio/wav")
            response = self.client.post("/api/voice/driver/", {"audio": audio, **({"profile": profile} if profile else {})})
            self.assertEqual(response.status_code, 200)
            return response.json()

        profile = submit("leijun-test-sr-1")["profile"]
        for other in ["fangjun-test-sr-1", "fangjun-test-sr-2", "liudehua-test-sr-1"]:
            self.assertEqual(submit(other, profile)["decision"], "uncertain")
        stt.assert_not_called()
        stt.return_value = {"transcript": "команда", "stt_latency_ms": 1}
        self.assertEqual(submit("leijun-test-sr-2", profile)["decision"], "matched")
        stt.assert_called_once()
