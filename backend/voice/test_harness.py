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
        create.return_value = tool_call("earnings_configure", '{"min_fare":600,"max_pickup":null}')
        result = run_demo(self.context, transcript="Давай ты сама будешь откликаться от шестисот рублей.")
        self.assertTrue(result["state"]["earnings"]["enabled"])
        self.assertEqual(result["state"]["earnings"]["min_fare"], 600)
        self.assertIsNone(result["state"]["earnings"]["max_pickup"])
        create.assert_called_once()

    def test_model_cannot_start_with_invalid_limit(self, openai):
        create = openai.return_value.__enter__.return_value.responses.create
        create.return_value = tool_call("earnings_configure", '{"min_fare":-500,"max_pickup":null}')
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
