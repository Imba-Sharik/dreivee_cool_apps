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
        self.assertEqual([tool["name"] for tool in create.call_args.kwargs["tools"]], ["ride_command"])
        create.assert_called_once()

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
        create.side_effect = [tool_call("get_orders"), tool_call("ride_command",
            '{"action":"bid","order":"market","value":500}')]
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
