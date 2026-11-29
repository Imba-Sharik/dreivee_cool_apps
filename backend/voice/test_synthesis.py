from unittest.mock import Mock

from django.test import SimpleTestCase

from .synthesis import SpeechStream, SpeechSynthesisError


class SpeechStreamTests(SimpleTestCase):
    async def test_first_chunk_is_relayed_before_reading_the_rest(self):
        def upstream():
            yield b"first packet"
            self.fail("Reading ahead would delay playback")

        response = Mock()
        response.iter_content.return_value = upstream()
        stream = SpeechStream(response).__aiter__()
        self.assertEqual(await anext(stream), b"first packet")
        await stream.aclose()
        response.close.assert_called_once()

    def test_empty_audio_fails_before_sending_success_headers(self):
        response = Mock()
        response.iter_content.return_value = iter([])
        with self.assertRaises(SpeechSynthesisError):
            SpeechStream(response)
