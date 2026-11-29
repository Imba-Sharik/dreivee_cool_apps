import json
import os
from unittest.mock import patch
from uuid import uuid4

from django.test import SimpleTestCase, TestCase

from .demo_api import run_demo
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


class DemoRideTests(TestCase):
    @patch("voice.demo_api.interpret", return_value=(None, {"text": "Цена 500 ₽.", "tts_text": "Цена пятьсот рублей."}))
    def test_demo_keeps_speech_separate_on_retry(self, interpret):
        context = dict(session=uuid4(), revision=0, request_id=uuid4())
        first = run_demo(context, transcript="Сколько стоит поездка?")
        self.assertEqual(first["answer"], "Цена 500 ₽.")
        self.assertEqual(first["tts_text"], "Цена пятьсот рублей.")
        self.assertEqual(run_demo(context, transcript="Сколько стоит поездка?"), first)
        interpret.assert_called_once()

    def setUp(self):
        self.session = uuid4()
        self.revision = 0

    def turn(self, text):
        context = dict(session=self.session, revision=self.revision, request_id=uuid4())
        result = run_demo(context, transcript=text)
        self.revision = result["state"]["revision"]
        return result["state"]

    def test_recommendation_arrival_rating_and_explicit_second_order(self):
        self.turn("Какой заказ лучше?")
        self.assertEqual(self.turn("Бери его")["order"], "market")
        self.turn("Скажи пассажиру, что я на месте")
        self.assertEqual(self.turn("Отправь")["messages"][0]["text"],
                         "Здравствуйте! Я на месте. У главного входа в ТЦ «Туймаада».")
        self.turn("Я на месте")
        self.assertEqual(self.turn("Я на месте")["stage"], "waiting")
        self.assertEqual(self.turn("Начни поездку")["stage"], "trip")
        self.assertEqual(self.turn("Заверши поездку")["stage"], "completed")
        self.assertEqual(self.turn("Четыре звезды")["ratings"], {"market": 4})
        self.assertEqual(self.turn("Предложи Ивану 650")["price"], 650)
        self.turn("Я на месте")
        self.turn("Начинай поездку")
        self.turn("Заверши поездку")
        self.assertEqual(self.turn("Пропусти оценку")["ratings"], {"market": 4})

    def test_clarify_target_and_reject_stale_turn(self):
        self.assertEqual(self.turn("Прими заказ")["stage"], "offer")
        self.assertEqual(self.turn("У театра")["order"], "theatre")
        old = dict(session=self.session, revision=self.revision, request_id=uuid4())
        self.turn("Я на месте")
        stale = run_demo(old, transcript="Начни поездку")
        self.assertEqual(stale["state"]["stage"], "waiting")

    def test_tool_call_and_idempotent_confirmation(self):
        with patch("voice.demo_api.interpret", return_value=({"action": "accept", "order": "market"}, "")):
            self.turn("Возьми мне, пожалуйста, тот, где Анна")
        self.turn("Напиши пассажиру: Буду у входа")
        context = dict(session=self.session, revision=self.revision, request_id=uuid4())
        result = run_demo(context, transcript="Отправь")
        replay = run_demo(context, transcript="Отправь")
        self.assertEqual(result, replay)
        self.assertEqual(len(replay["state"]["messages"]), 1)
