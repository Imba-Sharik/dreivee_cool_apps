import json
import os
from unittest.mock import patch

from django.test import SimpleTestCase

from .views import assistant_answer


@patch.dict(os.environ, {"OPENAI_API_KEY": "test-key", "OPENAI_MODEL": "gpt-6-luna"})
@patch("voice.llm_service.OpenAI")
class AssistantReplyTests(SimpleTestCase):
    def test_returns_separate_text_and_speech(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value.output_text = json.dumps({
            "text": "Подача — 800 м.",
            "tts_text": "[спокойно] Подача — восемьсот метров.",
        })

        self.assertEqual(assistant_answer("Далеко подавать?"), {
            "answer": "Подача — 800 м.",
            "tts_text": "[спокойно] Подача — восемьсот метров.",
            "status": "ok",
        })
        output_format = create.call_args.kwargs["text"]["format"]
        self.assertTrue(output_format["strict"])
        self.assertEqual(output_format["schema"]["required"], ["text", "tts_text"])

    def test_invalid_reply_uses_existing_fallback(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        for output in (
            "Обычная строка",
            '{"text": "Есть ответ"}',
            '{"text": "Есть ответ", "tts_text": " "}',
            '{"text": "Есть ответ", "tts_text": null}',
            '{"text": "Есть ответ", "tts_text": "Озвучка", "extra": "Лишнее поле"}',
        ):
            with self.subTest(output=output):
                create.return_value.output_text = output
                self.assertEqual(assistant_answer("Есть заказы?"), {
                    "answer": "Сейчас не могу ответить. Попробуй ещё раз.",
                    "status": "partial",
                })
