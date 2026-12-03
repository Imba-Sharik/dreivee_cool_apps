import json
import os
from threading import Lock
from time import time
from types import SimpleNamespace
from uuid import uuid4

import httpx


DEFAULT_MODEL = "GigaChat-3-Lightning"


class GigaChatClient:
    """Adapt GigaChat chat completions to the assistant's reply and tool contract."""

    def __init__(self, transport):
        self.transport = transport
        self.responses = self
        self._token = ""
        self._expires = 0
        self._lock = Lock()

    def _access_token(self):
        with self._lock:
            if time() + 30 >= self._expires:
                response = self.transport.post(
                    "https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
                    headers={"Authorization": "Basic " + os.environ["GIGACHAT_CREDENTIALS"],
                             "RqUID": str(uuid4()), "Accept": "application/json"},
                    data={"scope": os.getenv("GIGACHAT_SCOPE", "") or "GIGACHAT_API_PERS"},
                )
                response.raise_for_status()
                data = response.json()
                self._token = data["access_token"]
                expires = data["expires_at"]
                self._expires = expires / 1000 if expires > 10**12 else expires
            return self._token

    def create(self, **options):
        try:
            return self._complete(**options)
        except (httpx.HTTPError, IndexError, KeyError, TypeError, ValueError) as exc:
            raise OSError("GigaChat request failed") from exc

    def _complete(self, *, model, instructions, input, text, max_output_tokens, tools=(), **_):
        schema = text["format"]["schema"]
        reply_schema = set(schema.get("properties", {})) == {"text", "tts_text"}
        if reply_schema:
            output = "Для обычного ответа напиши только короткую реплику водителю обычным текстом, без JSON."
        else:
            output = ('Верни только JSON с результатом, а не описание схемы. Пример: {"orders":[]}. '
                      "Схема: " + json.dumps(schema, ensure_ascii=False))
        if tools:
            output += (
                '\nДля вызова инструмента вместо ответа верни {"tool":"имя","arguments":{}}. '
                "Допустимые инструменты: " + json.dumps(tools, ensure_ascii=False)
            )
        messages = [{"role": "system", "content": instructions + "\n" + output}]
        messages.extend([{"role": "user", "content": input}] if isinstance(input, str) else input)
        response = self.transport.post(
            "https://api.giga.chat/v1/chat/completions",
            headers={"Authorization": "Bearer " + self._access_token()},
            json={"model": model, "messages": messages, "max_tokens": max_output_tokens, "temperature": 0.1},
        )
        response.raise_for_status()
        choice = response.json()["choices"][0]
        content = choice["message"]["content"].strip()
        if content.startswith("```"):
            content = content.partition("\n")[2].removesuffix("```").strip()
        value = json.loads(content) if content.startswith("{") else None
        calls = []
        if tools and isinstance(value, dict) and value.keys() == {"tool", "arguments"}:
            if not isinstance(value["tool"], str) or not isinstance(value["arguments"], dict):
                raise ValueError("Invalid GigaChat tool call")
            calls.append(SimpleNamespace(type="function_call", name=value["tool"],
                                         arguments=json.dumps(value["arguments"], ensure_ascii=False)))
        elif reply_schema and value is None:
            content = json.dumps({"text": content, "tts_text": content}, ensure_ascii=False)
        return SimpleNamespace(
            status="completed" if choice["finish_reason"] == "stop" else "incomplete",
            output=calls, output_text=content, model=model,
        )

    def close(self):
        self.transport.close()
