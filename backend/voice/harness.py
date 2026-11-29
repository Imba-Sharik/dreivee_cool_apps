"""Session context, dialogue memory and bounded tool use for the driver assistant."""
import json
import logging
from dataclasses import dataclass

from .llm_service import AssistantUnavailable, parse_reply


logger = logging.getLogger(__name__)
MAX_OBSERVATIONS = 2
STATE_FIELDS = ("stage", "visible", "order", "focus", "pending", "draft", "price")


@dataclass(frozen=True)
class ObservationTool:
    """A read-only projection of the turn snapshot, with no executable callback."""

    name: str
    description: str
    fields: tuple[str, ...]

    def schema(self):
        return {
            "type": "function", "name": self.name, "description": self.description,
            "strict": True,
            "parameters": {"type": "object", "properties": {}, "required": [],
                           "additionalProperties": False},
        }


# New agent tools stay private until the team selects a demo scenario.
OBSERVATION_TOOLS: tuple[ObservationTool, ...] = ()


def shift_context(state):
    return {key: state[key] for key in STATE_FIELDS}


def dialogue_input(history, text):
    return [*history, {"role": "user", "content": text}]


def run_turn(request, messages, context, command_schema, actions, observations):
    """Return an answer or hand one legacy command back to Django for validation.

    request is a generator so the voice path can forward speech events immediately.
    Once an observation was requested, the remainder of the turn is read-only.
    """
    readers = {tool.name: tool for tool in observations}
    read_schemas = [tool.schema() for tool in observations]
    inputs = list(messages)
    for step in range(MAX_OBSERVATIONS + 1):
        schemas = read_schemas if step < MAX_OBSERVATIONS else []
        if step == 0:
            schemas = [command_schema, *schemas]
        response = yield from request(inputs, schemas)
        if response.status != "completed":
            raise AssistantUnavailable("Incomplete model response")
        calls = [item for item in response.output if item.type == "function_call"]
        if not calls:
            logger.debug("Assistant reply step=%d", step + 1)
            return None, parse_reply(response.output_text)
        if len(calls) != 1:
            raise AssistantUnavailable("Expected a single tool call")
        call = calls[0]
        if call.name == command_schema["name"] and step == 0:
            command = json.loads(call.arguments)
            if isinstance(command, dict) and command.get("action") in actions:
                logger.debug("Assistant proposed demo command action=%s", command["action"])
                return command, None
            raise AssistantUnavailable("Invalid demo command")
        reader = readers.get(call.name)
        if reader is None or step >= MAX_OBSERVATIONS or json.loads(call.arguments) != {}:
            raise AssistantUnavailable("Observation not permitted")
        observation = {field: context[field] for field in reader.fields}
        logger.debug("Assistant observation tool=%s step=%d", reader.name, step + 1)
        inputs = [*inputs, *response.output, {
            "type": "function_call_output", "call_id": call.call_id,
            "output": json.dumps(observation, ensure_ascii=False),
        }]
