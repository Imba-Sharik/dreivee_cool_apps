"""Logic checks that do not need the historical dataset."""

import time
from datetime import datetime, timezone
from unittest.mock import patch

from django.db import DatabaseError
from django.test import SimpleTestCase

from .history import (
    FEED_SLOTS,
    HistoryUnavailable,
    _bounds,
    _fetch,
    _limit,
    _naive,
    _with_reader,
    classify_history_question,
    driver_earnings,
    feed_pending,
    reply_for_driver,
)


class HistoryLogicTests(SimpleTestCase):
    def test_demo_phrase_is_not_history(self):
        topic, _extra = classify_history_question("Какой заказ лучше?")
        self.assertIsNone(topic)

    def test_missing_driver_is_not_replaced(self):
        self.assertIsNone(reply_for_driver("мой заработок", None))

    def test_naive_clock_is_kept(self):
        aware = datetime(2025, 12, 1, 8, 0, tzinfo=timezone.utc)
        self.assertEqual(_naive(aware), datetime(2025, 12, 1, 8, 0))

    def test_earnings_question_does_not_open_feed(self):
        payload = {
            "driver_id": 250,
            "found": True,
            "shifts": 3,
            "rides": 4,
            "earnings": 0,
            "shifts_without_rides": 1,
        }
        with patch("voice.history.driver_earnings", return_value={"data": payload, "queries": 1, "context_bytes": 40}):
            with patch("voice.history.last_snapshot") as feed:
                answer = reply_for_driver("мой заработок", 250)
        feed.assert_not_called()
        self.assertIn("0 ₽", answer["text"])
        self.assertIn("декабря 2025", answer["text"])
        self.assertLess(answer["context_bytes"], 2000)

    def test_driver_outside_range_does_not_query(self):
        with patch("voice.history._fetch") as fetch:
            answer = reply_for_driver("мой заработок", 99999)
        fetch.assert_not_called()
        self.assertEqual(answer["queries"], 0)
        self.assertIn("не входит", answer["text"])

    def test_interval_is_clipped_to_december(self):
        start, end = _bounds(datetime(2020, 1, 1), datetime(2030, 1, 1))
        self.assertEqual(start, datetime(2025, 12, 1))
        self.assertEqual(end, datetime(2025, 12, 22))

    def test_limit_is_capped(self):
        self.assertEqual(_limit(10_000), 10)
        self.assertEqual(_limit(0), 1)

    def test_missing_schema_is_an_explicit_gap(self):
        with patch("voice.history._fetch", side_effect=HistoryUnavailable()):
            packed = driver_earnings(250)
            answer = reply_for_driver("мой заработок", 250)
        self.assertFalse(packed["data"]["found"])
        self.assertEqual(packed["data"]["reason"], "history_unavailable")
        self.assertIn("недоступна", answer["text"])

    def test_database_error_becomes_unavailable(self):
        class Missing:
            def cursor(self):
                raise DatabaseError("missing relation")

        with patch("voice.history.connection", Missing()):
            with self.assertRaises(HistoryUnavailable):
                _fetch("SELECT 1", [])

    def test_feed_queue_rejects_overflow(self):
        def slow(_fn):
            time.sleep(0.4)
            return {"available": True}

        with patch("voice.history.SLOT_WAIT_SECONDS", 0.01):
            with patch("voice.history._run_reader", side_effect=slow):
                import threading
                results = []

                def call():
                    results.append(_with_reader(lambda _reader: None))

                threads = [threading.Thread(target=call) for _ in range(FEED_SLOTS + 3)]
                for thread in threads:
                    thread.start()
                for thread in threads:
                    thread.join()
        self.assertIn({"available": False, "reason": "feed_busy"}, results)
        self.assertEqual(feed_pending(), 0)
