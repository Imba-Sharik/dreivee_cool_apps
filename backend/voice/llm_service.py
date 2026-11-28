import os
from functools import lru_cache
from pathlib import Path

from openai import APIError, OpenAI


class AssistantUnavailable(Exception):
    pass


@lru_cache(maxsize=1)
def system_instructions():
    return Path(__file__).with_name("prompts").joinpath("system.md").read_text(encoding="utf-8")


def generate_answer(transcript):
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    model = os.getenv("OPENAI_MODEL", "").strip()
    if not api_key or not model:
        raise AssistantUnavailable("Configure OPENAI_API_KEY and OPENAI_MODEL.")

    try:
        with OpenAI(api_key=api_key, timeout=10.0, max_retries=0) as client:
            response = client.responses.create(
                model=model,
                instructions=system_instructions(),
                input=transcript,
                max_output_tokens=300,
                store=False,
            )
    except (APIError, OSError) as exc:
        raise AssistantUnavailable("Could not generate an assistant answer.") from exc

    answer = response.output_text.strip()
    if not answer:
        raise AssistantUnavailable("OpenAI returned an empty answer.")
    return answer
