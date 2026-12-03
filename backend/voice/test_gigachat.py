import os
from time import time
from unittest import TestCase
from unittest.mock import patch

import httpx

from .gigachat_service import GigaChatClient
from .llm_service import REPLY_FORMAT, configured_model, parse_reply


class GigaChatTests(TestCase):
    @patch.dict(os.environ, {"VOICE_LLM_PROVIDER": "gigachat", "GIGACHAT_MODEL": "",
                             "GIGACHAT_CREDENTIALS": "", "DEEPSEEK_API_KEY": "test"})
    def test_selected_provider_does_not_fall_back(self):
        self.assertEqual(configured_model(), "")
        with patch.dict(os.environ, {"GIGACHAT_CREDENTIALS": "test"}):
            self.assertEqual(configured_model(), "GigaChat-3-Lightning")

    @patch.dict(os.environ, {"GIGACHAT_CREDENTIALS": "test", "GIGACHAT_SCOPE": "GIGACHAT_API_PERS"})
    def test_reuses_oauth_token_and_adapts_replies_and_tools(self):
        requests = []

        def respond(request):
            requests.append(request)
            if request.url.path.endswith("/oauth"):
                self.assertEqual(request.headers["Authorization"], "Basic test")
                return httpx.Response(200, json={"access_token": "fixture", "expires_at": int(time()) + 600})
            self.assertEqual(request.headers["Authorization"], "Bearer fixture")
            content = "Короткая подача экономит время."
            if len(requests) == 3:
                content = '{"tool":"start","arguments":{}}'
            return httpx.Response(200, json={"choices": [{"finish_reason": "stop", "message": {"content": content}}]})

        with httpx.Client(transport=httpx.MockTransport(respond)) as transport:
            client = GigaChatClient(transport)
            options = dict(model="GigaChat-3-Lightning", instructions="Ответь коротко.", input="Что дальше?",
                           text={"format": REPLY_FORMAT}, max_output_tokens=100)
            reply = client.create(**options)
            self.assertEqual(parse_reply(reply.output_text)["tts_text"], "Короткая подача экономит время.")
            tool = client.create(**options, tools=[{"name": "start"}]).output[0]
            self.assertEqual((tool.type, tool.name, tool.arguments), ("function_call", "start", "{}"))
        self.assertEqual(len(requests), 3)
