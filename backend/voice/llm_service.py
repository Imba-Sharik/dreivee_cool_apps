import json
import os
from functools import lru_cache
from pathlib import Path

from openai import APIError, AsyncOpenAI, OpenAI


REPLY_FIELDS = ("text", "tts_text")
REPLY_FORMAT = {
    "type": "json_schema",
    "name": "drivee_reply",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {field: {"type": "string"} for field in REPLY_FIELDS},
        "required": list(REPLY_FIELDS),
        "additionalProperties": False,
    },
}


class AssistantUnavailable(Exception):
    pass


@lru_cache(maxsize=1)
def system_instructions():
    return Path(__file__).with_name("prompts").joinpath("system.md").read_text(encoding="utf-8")


def answer_request(transcript, instructions):
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    model = os.getenv("OPENAI_MODEL", "").strip()
    if not api_key or not model:
        raise AssistantUnavailable("Configure OPENAI_API_KEY and OPENAI_MODEL.")

    return api_key, {
        "model": model,
        "instructions": system_instructions() if instructions is None else instructions,
        "input": transcript,
        "text": {"format": REPLY_FORMAT},
        "max_output_tokens": 300,
        "store": False,
    }


def generate_answer(transcript, *, instructions=None):
    try:
        api_key, request = answer_request(transcript, instructions)
        with OpenAI(api_key=api_key, timeout=10.0, max_retries=0) as client:
            response = client.responses.create(**request)
    except (APIError, OSError) as exc:
        raise AssistantUnavailable("Could not generate an assistant answer.") from exc

    return parse_reply(response.output_text)


async def generate_answer_async(transcript, *, instructions=None):
    try:
        api_key, request = answer_request(transcript, instructions)
        async with AsyncOpenAI(api_key=api_key, timeout=10.0, max_retries=0) as client:
            response = await client.responses.create(**request)
    except (APIError, OSError) as exc:
        raise AssistantUnavailable("Could not generate an assistant answer.") from exc

    return parse_reply(response.output_text)


def parse_reply(output_text):
    try:
        reply = json.loads(output_text)
    except json.JSONDecodeError as exc:
        raise AssistantUnavailable("OpenAI returned an invalid reply.") from exc
    if not isinstance(reply, dict) or reply.keys() != set(REPLY_FIELDS):
        raise AssistantUnavailable("OpenAI returned unexpected reply fields.")
    if any(not isinstance(value, str) or not value.strip() for value in reply.values()):
        raise AssistantUnavailable("OpenAI returned an empty or invalid reply field.")
    return {field: reply[field].strip() for field in REPLY_FIELDS}
