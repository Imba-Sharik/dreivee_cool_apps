import json
import os
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase

from .demo_api import run_demo
from .harness import ObservationTool


def tool_call(name, arguments="{}", call_id="call_1"):
    call = SimpleNamespace(type="function_call", name=name, call_id=call_id, arguments=arguments)
    return SimpleNamespace(status="completed", output=[call], output_text="")


@patch.dict(os.environ, {"OPENAI_API_KEY": "test", "OPENAI_MODEL": "test"})
@patch("voice.demo_intent.OpenAI")
class HarnessTests(TestCase):
    def setUp(self):
        self.context = dict(session=uuid4(), revision=0, request_id=uuid4())

    def turn(self):
        return run_demo(self.context, transcript="Что сейчас доступно?")

    def test_unregistered_tool_cannot_execute(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value = tool_call("get_orders")
        result = self.turn()
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["state"]["revision"], 0)
        advertised = {tool["name"] for tool in create.call_args.kwargs["tools"]}
        self.assertEqual(advertised, {
            "orders_recommend", "orders_accept", "orders_decline", "orders_bid",
            "trip_arrive", "trip_start", "trip_finish", "trip_rate", "trip_skip_rating",
            "trip_meeting", "trip_destination", "messages_draft_passenger", "messages_draft_support",
            "messages_confirm", "messages_cancel",
            "earnings_configure", "earnings_stop", "earnings_clarify", "earnings_status",
            "demand_forecast", "demand_plan", "demand_events", "demand_show", "demand_depart", "demand_cancel_route",
        })
        create.assert_called_once()

    def test_conversational_request_enables_auto_replies(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value = tool_call("earnings_configure", '{"min_fare":600,"max_pickup":null,"work_area":null,"home_direction":null}')
        result = run_demo(self.context, transcript="Давай ты сама будешь откликаться от шестисот рублей.")
        self.assertTrue(result["state"]["earnings"]["enabled"])
        self.assertEqual(result["state"]["earnings"]["min_fare"], 600)
        self.assertIsNone(result["state"]["earnings"]["max_pickup"])
        create.assert_called_once()

    def test_recommendation_reads_shift_before_selecting_focus_for_bid(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.side_effect = [
            tool_call("get_driver_preferences"),
            tool_call("get_available_orders", call_id="call_2"),
            SimpleNamespace(status="completed", output=[], output_text='{"order":"theatre"}'),
        ]
        result = run_demo(self.context, transcript="Найди выгодный заказ по пути в Сайсары")
        self.assertIn("Театр", result["answer"])
        self.assertEqual(result["state"]["stage"], "offer")
        first, second, last = [call.kwargs for call in create.call_args_list]
        self.assertEqual({tool["name"] for tool in first["tools"]}, {"get_driver_preferences", "get_available_orders"})
        self.assertEqual(json.loads(second["input"][-1]["output"])["preferences"]["requested_direction"], "Сайсары")
        self.assertEqual(list(json.loads(last["input"][-1]["output"])["candidates"]), ["theatre"])
        self.assertEqual(last["tools"], [])
        self.context.update(revision=result["state"]["revision"], request_id=uuid4())
        state = run_demo(self.context, transcript="Ставь 500")["state"]
        self.assertEqual((state["order"], state["price"]), ("theatre", 500))
        self.assertEqual(create.call_count, 3)

    def test_recommendation_uses_current_position_and_asks_for_unknown_home(self, openai):
        for phrase, expected in (("Найди выгодный заказ по пути домой", "Назови район"),
                                 ("Найди заказ по пути в Москву", "Не нашла"),
                                 ("Найди заказ по пути в Сайсары", "Подходящих заказов пока нет")):
            self.context.update(driver_position=[129.677, 62.023], request_id=uuid4())
            result = run_demo(self.context, transcript=phrase)
            self.assertIn(expected, result["answer"])
            self.context["revision"] = result["state"]["revision"]
        openai.assert_not_called()

    def test_model_cannot_start_with_invalid_limit(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value = tool_call("earnings_configure", '{"min_fare":-500,"max_pickup":null,"work_area":null,"home_direction":null}')
        result = self.turn()
        self.assertFalse(result["state"]["earnings"]["enabled"])
        self.assertTrue(result["state"]["earnings"]["configuring"])

    def test_bid_cannot_override_action_or_add_arguments(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value = tool_call("orders_bid", '{"order":"market","value":500,"action":"accept"}')
        result = self.turn()
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["state"]["revision"], 0)

    @patch("voice.harness.OBSERVATION_TOOLS", (ObservationTool("get_orders", "Заказы", ("visible",)),))
    def test_observation_returns_to_model(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.side_effect = [tool_call("get_orders"), SimpleNamespace(
            status="completed", output=[], output_text='{"text":"Два заказа.","tts_text":"Два заказа."}')]
        result = self.turn()
        self.assertEqual(result["answer"], "Два заказа.")
        second = create.call_args.kwargs
        observation = second["input"][-1]
        self.assertEqual(observation["call_id"], "call_1")
        self.assertEqual(json.loads(observation["output"]), {"visible": ["market", "theatre"]})
        self.assertEqual([tool["name"] for tool in second["tools"]], ["get_orders"])

    @patch("voice.harness.OBSERVATION_TOOLS", (ObservationTool("get_orders", "Заказы", ("visible",)),))
    def test_observation_cannot_turn_into_a_bid(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.side_effect = [tool_call("get_orders"), tool_call("orders_bid",
            '{"order":"market","value":500}')]
        result = self.turn()
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["state"]["price"], 0)
        self.assertEqual(result["state"]["revision"], 0)

    @patch("voice.harness.OBSERVATION_TOOLS", (ObservationTool("get_orders", "Заказы", ("visible",)),))
    def test_observation_budget_ends_the_loop(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value = tool_call("get_orders")
        self.assertEqual(self.turn()["status"], "partial")
        self.assertEqual(create.call_count, 3)
        self.assertEqual(create.call_args.kwargs["tools"], [])
