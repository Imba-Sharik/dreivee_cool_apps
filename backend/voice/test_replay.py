from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase


class ReplayTests(TestCase):
    def test_voice_and_feed_share_the_current_snapshot_and_notice_expiry(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            sources = {
                "sample.json": '{"shift_id":70736,"start":"2025-12-01 07:00:00","end":"2025-12-01 07:10:00"}',
                "orders.csv": (
                    "order_id,created_ts,from_zone,to_zone,passenger_price,recommended_price,trip_duration_s\n"
                    "101,2025-12-01 06:59:00,20,29,450,450,300\n"
                    "102,2025-12-01 06:59:30,21,28,550,600,300\n"
                    "103,2025-12-01 07:01:00,22,26,500,500,300\n"
                ),
                "feed_snapshots.csv": (
                    "ts,order_ids,pickup_m\n"
                    "2025-12-01 07:00:00,101,500\n"
                    "2025-12-01 07:01:00,103,600\n"
                ),
                "smart_notifications.csv": (
                    "sent_ts,order_id,pickup_m,price\n"
                    "2025-12-01 07:00:00,102,100,525\n"
                ),
            }
            for filename, contents in sources.items():
                (root / filename).write_text(contents, encoding="utf-8")
            with (patch.dict("os.environ", {"DRIVEE_REPLAY_DIR": folder}),
                  patch("voice.demo_api.time") as api_clock,
                  patch("voice.replay.time") as replay_clock,
                  patch("voice.demo_intent.get_openai_client") as model):
                api_clock.time.return_value = replay_clock.time.return_value = 10000
                opened = self.client.post("/api/demo/replay/")
                self.assertEqual(opened.status_code, 201)
                initial = opened.json()
                self.assertEqual(initial["state"]["visible"], ["102", "101"])
                self.assertEqual(initial["state"]["notification_ids"], ["102"])
                self.assertEqual(initial["state"]["orders"]["102"]["fare"], 525)
                session = initial["session"]
                context = {"session": session, "revision": 0, "request_id": str(uuid4())}

                replay_clock.time.return_value = 10009
                snapshot = self.client.get(f"/api/demo/replay/{session}/").json()["state"]
                self.assertEqual(snapshot["visible"], ["101"])
                self.assertEqual(snapshot["notification_ids"], [])
                self.assertEqual(snapshot["revision"], 0)

                unavailable = self.client.post("/api/demo/command/", {
                    **context, "action": "accept", "order": "102", "expected_fare": 525,
                }, content_type="application/json").json()
                self.assertEqual(unavailable["state"]["stage"], "offer")
                self.assertEqual(unavailable["answer"], "Нет доступного заказа за эту цену.")

                replay_clock.time.return_value = 10061
                context.update(revision=unavailable["state"]["revision"], request_id=str(uuid4()))
                recommendation = self.client.post("/api/voice/answer/", {
                    "demo": context, "transcript": "Найди выгодный заказ",
                }, content_type="application/json").json()
                self.assertEqual(recommendation["state"]["visible"], ["103"])
                self.assertEqual(recommendation["log_details"]["order_id"], "103")
                self.assertIn("500 рублей", recommendation["answer"])
                context.update(revision=recommendation["state"]["revision"], request_id=str(uuid4()))
                setup = self.client.post("/api/voice/answer/", {
                    "demo": context, "transcript": "Включи режим заработка",
                }, content_type="application/json").json()
                self.assertEqual(setup["state"]["earnings"]["suggested_fare"], 500)
                model.assert_not_called()
