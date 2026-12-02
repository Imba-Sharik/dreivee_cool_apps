from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase

from .test_replay import write_replay_files


class ReplayLeakageTests(TestCase):
    def test_equal_prefixes_hide_future_orders_and_closed_totals(self):
        outputs = []
        with TemporaryDirectory() as directory, patch("voice.demo_api.time.time", return_value=10000):
            write_replay_files(directory)
            for future_id, final_price in (("991", "8001"), ("992", "8002")):
                files = {}
                for path in Path(directory).glob("*.csv"):
                    raw = path.read_text(encoding="utf-8").replace("103,", future_id + ",")
                    if path.stem == "orders":
                        lines = raw.splitlines()
                        raw = "\n".join([lines[0] + ",final_price", *(line + "," + final_price for line in lines[1:])])
                    files[path.stem] = SimpleUploadedFile(path.name, raw.encode())
                reply = self.client.post("/api/demo/replay/final/", files)
                self.assertEqual(reply.status_code, 201)
                initial = reply.json()
                state = initial["state"]
                self.assertNotIn(future_id, state["visible"])
                self.assertNotIn(future_id, state["orders"])
                self.assertEqual(state["completed_fares"], {})
                context = {"session": initial["session"], "request_id": str(uuid4()), "revision": 0}
                recommendation = self.client.post("/api/demo/recommendation/", context, content_type="application/json")
                self.assertEqual(recommendation.status_code, 200)
                context["request_id"] = str(uuid4())
                answer = self.client.post("/api/voice/answer/", {"demo": context, "transcript": "Подведи итоги смены"},
                                          content_type="application/json")
                self.assertEqual(answer.status_code, 200)
                self.assertNotIn(final_price, answer.json()["answer"])
                context.update(request_id=str(uuid4()), revision=answer.json()["state"]["revision"])
                forecast = self.client.post("/api/demo/command/", {**context, "action": "demand_forecast", "period": 30},
                                            content_type="application/json")
                self.assertEqual(forecast.status_code, 200)
                self.assertIn("нет данных", forecast.json()["answer"])
                outputs.append((recommendation.json(), answer.json()["answer"], forecast.json()["answer"]))
        self.assertEqual(*outputs)
