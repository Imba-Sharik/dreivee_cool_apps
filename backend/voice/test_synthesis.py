from unittest.mock import Mock, patch

from django.test import SimpleTestCase
from redis import ConnectionError

from .synthesis import SpeechStream, SpeechSynthesisError, audio_cache_key, cache_audio, read_cached_audio, synthesize


class SpeechStreamTests(SimpleTestCase):
    @patch("voice.synthesis.read_cached_audio", return_value=b"audio")
    def test_voice_cues_share_the_same_cache_key(self, read):
        synthesize("[дружелюбно] Пожалуйста! [pause] Буду молчать.")
        synthesize("Пожалуйста! Буду молчать.")
        self.assertEqual(read.call_args_list[0], read.call_args_list[1])
        config = ("url", "model", "voice")
        self.assertNotEqual(audio_cache_key("Заказ [123]", config), audio_cache_key("Заказ 123", config))

    async def test_first_chunk_is_relayed_before_reading_the_rest(self):
        def upstream():
            yield b"first packet"
            self.fail("Reading ahead would delay playback")

        response = Mock()
        response.iter_bytes.return_value = upstream()
        stream = SpeechStream(response).__aiter__()
        self.assertEqual(await anext(stream), b"first packet")
        await stream.aclose()
        response.close.assert_called_once()

    def test_empty_audio_fails_before_sending_success_headers(self):
        response = Mock()
        response.iter_bytes.return_value = iter([])
        with self.assertRaises(SpeechSynthesisError):
            SpeechStream(response)

    @patch("voice.synthesis.cache_audio")
    async def test_only_complete_stream_is_cached(self, cache_audio):
        response = Mock()
        response.iter_bytes.return_value = iter([b"first", b"second"])
        stream = SpeechStream(response, "test-key")
        iterator = stream.__aiter__()
        self.assertEqual(await anext(iterator), b"first")
        await iterator.aclose()
        cache_audio.assert_not_called()
        response.iter_bytes.return_value = iter([b"first", b"second"])
        self.assertEqual([chunk async for chunk in SpeechStream(response, "test-key")],
                         [b"first", b"second"])
        cache_audio.assert_called_once_with("test-key", b"firstsecond")

    @patch("voice.synthesis.client.send")
    @patch("voice.synthesis.read_cached_audio", return_value=b"cached mp3")
    async def test_cache_hit_plays_without_calling_fish(self, read, send):
        self.assertEqual([chunk async for chunk in synthesize("Тест.")], [b"cached mp3"])
        send.assert_not_called()

    @patch("voice.synthesis.audio_cache")
    def test_redis_failure_falls_back(self, cache):
        cache.return_value.get.side_effect = ConnectionError()
        cache.return_value.eval.side_effect = ConnectionError()
        self.assertIsNone(read_cached_audio("test-key"))
        self.assertFalse(cache_audio("test-key", b"binary"))
